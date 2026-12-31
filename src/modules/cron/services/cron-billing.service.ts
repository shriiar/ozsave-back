import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import mongoose, { Model, Types } from 'mongoose';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { AnalyticsService } from 'src/modules/analytics/services/analytics.service';
import { BalanceService } from 'src/modules/balance/services/balance.service';
import { Billing } from 'src/modules/billing/billing.model';
import { Cost } from 'src/modules/cost/cost.model';
import * as moment from 'moment-timezone';
import { UserCostAnalyticsService } from 'src/modules/user-analytics/services/user-cost-analytics.service';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { inTransaction } from 'src/common/utils/transaction';
import { nextBillDate } from 'src/modules/billing/bill-schedule';

@Injectable()
export class CronBillingService {

    constructor(
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly balanceService: BalanceService,
        private readonly userCostAnalyticsService: UserCostAnalyticsService,
        private readonly notify: NotificationService,
    ) { }

    private readonly logger = new Logger(CronBillingService.name);

    @Cron(CronExpression.EVERY_HOUR)
    // @Cron("*/1 * * * *") // Every minute for testing
    async handleDailyBillingCron() {
        const tz = DEFAULT_TIMEZONE;
        const today = moment.tz(tz).startOf('day');
        const todayEnd = today.clone().endOf('day').toDate();

        this.logger.log(`Billing cron running for day ${today.format('YYYY-MM-DD')} (${tz})`);

        // Every active bill whose next charge is today or already past. A charge date is missed when the
        // server wasn't running at all that day; it's charged now, on the date it was due, so the bill
        // doesn't stop for good. (A paused bill is moved past the dates it was paused for when it's
        // started again, so those are never charged.)
        const dueBillings = await this.billingModel
            .find({ isActive: true, nextRunAt: { $lte: todayEnd } }, { _id: 1 })
            .lean();

        if (!dueBillings.length) {
            this.logger.log('No billings due today');
            return;
        }

        this.logger.log(`Found ${dueBillings.length} billing(s) due today or missed`);

        for (const due of dueBillings) {
            // one charge date at a time, each in its own transaction; at most a year of weekly charges a run
            for (let i = 0; i < 60; i++) {
                const more = await this.processSingleBilling(due._id as Types.ObjectId, today);
                if (!more) break;
            }
        }
    }


    /** Charges the bill's next charge date if it's today or past. Returns true when it charged one. */
    private async processSingleBilling(billingId: Types.ObjectId, today: moment.Moment): Promise<boolean> {
        const tz = DEFAULT_TIMEZONE;

        try {
            // Run again from the start if it clashes with someone changing this house's balances at the same
            // moment, so the bill isn't skipped. Everything is read afresh inside, so a rerun starts clean.
            const result = await inTransaction(this.connection, async (session) => {
                const billing = await this.billingModel.findById(billingId).session(session);
                if (!billing || !billing.isActive || !billing.nextRunAt) return null;

                // The date this charge is for: today, or a day that was missed
                const runDay = moment.tz(billing.nextRunAt, tz).startOf('day');
                if (runDay.isAfter(today, 'day')) return null; // nothing due yet

                // Past its end date: it stops, nothing more is charged
                if (billing.endDate && runDay.isAfter(moment.tz(billing.endDate, tz).startOf('day'), 'day')) {
                    billing.isActive = false;
                    billing.updatedAt = new Date();
                    await billing.save({ session });
                    return null;
                }

                // Already charged for this date (it can't normally happen: the charge and moving the date on
                // are saved together). Move on without charging it twice.
                if (billing.lastRunAt && !moment.tz(billing.lastRunAt, tz).isBefore(runDay, 'day')) {
                    this.logger.warn(`Billing ${billing._id} already charged for ${runDay.format('YYYY-MM-DD')}, moving on`);
                    billing.nextRunAt = nextBillDate(billing as any, runDay, tz).toDate();
                    await billing.save({ session });
                    return { cost: null, billingId: billing._id, nextRunMoment: moment.tz(billing.nextRunAt, tz), isActive: billing.isActive };
                }

                this.logger.log(
                    `Processing billing ${billing._id} for ${billing.house ? `house ${billing.house}` : 'a person (no house)'}`,
                );

                // Nobody who has left the house is charged. Leaving takes people off the house's bills, but a
                // bill from before that rule (or one paused when they left) can still list them: they come off
                // it now, as they would have when they left. If the person who pays has left, it isn't charged.
                if (billing.house) {
                    const house = await this.connection
                        .collection('houses')
                        .findOne({ _id: new Types.ObjectId(String(billing.house)) }, { projection: { members: 1 }, session });
                    const members = new Set(((house?.members ?? []) as Types.ObjectId[]).map(String));
                    if (!members.has(String(billing.paidBy))) {
                        this.logger.warn(`Billing ${billing._id}: the person who pays isn't in its house; not charged`);
                        // skip this date (not charged) so it isn't tried again every hour
                        billing.nextRunAt = nextBillDate(billing as any, runDay, tz).toDate();
                        await billing.save({ session });
                        return null;
                    }
                    const stillIn = (billing.sharedBy as Types.ObjectId[]).filter((u) => members.has(String(u)));
                    if (stillIn.length !== billing.sharedBy.length) {
                        this.logger.warn(`Billing ${billing._id}: ${billing.sharedBy.length - stillIn.length} person(s) who left taken off it`);
                        billing.sharedBy = stillIn.length ? stillIn : [billing.paidBy as Types.ObjectId];
                    }
                }
                // a bill only for the person who pays it is theirs (no house), like any other cost
                const ownBill =
                    billing.sharedBy.length === 1 && new Types.ObjectId(billing.sharedBy[0] as any).equals(billing.paidBy as any);
                if (ownBill) billing.house = null;

                // 1) Create a Cost for today
                const cost = new this.costModel({
                    _id: new Types.ObjectId(),
                    name: billing.name,
                    date: runDay.toDate(), // the day it was due, also for a missed day
                    paidBy: billing.paidBy,
                    addedBy: billing.addedBy, // or billing.paidBy, your call
                    updatedBy: billing.addedBy,
                    sharedBy: billing.sharedBy,
                    amountCents: billing.amountCents,
                    category: billing.category,
                    house: ownBill ? null : billing.house,
                    files: billing.files,
                    notes: billing.notes,
                    // So goals know this is a bill, not spending someone could cut back on
                    billing: billing._id,
                });

                await cost.save({ session });

                // 2) Update balances
                await this.balanceService.applyForAdd(
                    {
                        house: cost.house,
                        paidBy: cost.paidBy,
                        sharedBy: cost.sharedBy as any,
                        amountCents: cost.amountCents,
                    },
                    session,
                );

                if (billing.house) {
                    await this.balanceService.compactHouseBalances(billing.house.toString(), session);
                }

                // 3) Analytics
                await this.userCostAnalyticsService.onCostAdd(
                    {
                        userId: cost.paidBy,       // analytics tied to payer
                        houseId: cost.house,
                        amountCents: cost.amountCents,
                        category: cost.category,
                        date: cost.date,
                    },
                    session,
                );

                // 4) Move billing to next run
                const nextRunMoment = nextBillDate(billing as any, runDay, tz);

                // Handle endDate: if nextRun is after endDate, deactivate
                let isActive: boolean = billing.isActive;
                if (billing.endDate) {
                    const end = moment.tz(billing.endDate, tz).startOf('day');
                    if (nextRunMoment.isAfter(end, 'day')) {
                        isActive = false;
                        this.logger.log(`Deactivating billing ${billing._id} because endDate reached`);
                    }
                }

                billing.lastRunAt = runDay.toDate();
                billing.nextRunAt = nextRunMoment.toDate();
                billing.isActive = isActive;
                billing.updatedAt = new Date();

                await billing.save({ session });
                return { cost, billingId: billing._id, nextRunMoment, isActive };
            });

            if (!result) return false;
            if (!result.cost) return true; // moved on without charging
            this.notify.billCostCreated(result.cost as any);
            this.logger.log(
                `Billing ${result.billingId} processed. Next run at ${result.nextRunMoment.format('YYYY-MM-DD')}, active=${result.isActive}`,
            );
            return result.isActive;
        } catch (err) {
            this.logger.error(`Error while processing billing ${billingId}: ${err.message}`, err.stack);
            return false;
        }
    }
}
