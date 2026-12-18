import { Injectable, Logger } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { Cron, CronExpression } from '@nestjs/schedule';
import mongoose, { Model, Types } from 'mongoose';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { AnalyticsService } from 'src/modules/analytics/services/analytics.service';
import { BalanceService } from 'src/modules/balance/services/balance.service';
import { Billing, BillingDocument } from 'src/modules/billing/billing.model';
import { Cost } from 'src/modules/cost/cost.model';
import * as moment from 'moment-timezone';
import { BillingFrequency } from 'src/modules/billing/billing.interface';
import { UserCostAnalyticsService } from 'src/modules/user-analytics/services/user-cost-analytics.service';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { inTransaction } from 'src/common/utils/transaction';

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
        const todayStart = today.toDate();
        const todayEnd = today.clone().endOf('day').toDate();

        this.logger.log(`Billing cron running for day ${today.format('YYYY-MM-DD')} (${tz})`);

        // Find all billings that are:
        // - active
        // - scheduled for today (nextRunAt in [todayStart, todayEnd])
        // - not already ended (endDate is null or >= todayStart)
        const dueBillings = await this.billingModel.find({
            isActive: true,
            nextRunAt: { $gte: todayStart, $lte: todayEnd },
            $or: [{ endDate: null }, { endDate: { $gte: todayStart } }],
        });

        if (!dueBillings.length) {
            this.logger.log('No billings due today');
            return;
        }

        this.logger.log(`Found ${dueBillings.length} billing(s) due today`);

        for (const billing of dueBillings) {
            await this.processSingleBilling(billing, today);
        }
    }


    private async processSingleBilling(due: BillingDocument, today: moment.Moment) {
        const tz = DEFAULT_TIMEZONE;

        try {
            // Run again from the start if it clashes with someone changing this house's balances at the same
            // moment, so the bill isn't skipped. Everything is read afresh inside, so a rerun starts clean.
            const result = await inTransaction(this.connection, async (session) => {
                const billing = await this.billingModel.findById(due._id).session(session);
                if (!billing || !billing.isActive) return null;

                // Idempotency: if lastRunAt is already today, skip
                if (billing.lastRunAt && moment.tz(billing.lastRunAt, tz).isSame(today, 'day')) {
                    this.logger.warn(`Billing ${billing._id} already processed for ${today.format('YYYY-MM-DD')}, skipping`);
                    return null;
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
                    date: today.toDate(),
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
                const nextRunMoment = this.computeNextRunDate(billing, tz);

                // Handle endDate: if nextRun is after endDate, deactivate
                let isActive: boolean = billing.isActive;
                if (billing.endDate) {
                    const end = moment.tz(billing.endDate, tz).startOf('day');
                    if (nextRunMoment.isAfter(end, 'day')) {
                        isActive = false;
                        this.logger.log(`Deactivating billing ${billing._id} because endDate reached`);
                    }
                }

                billing.lastRunAt = today.toDate();
                billing.nextRunAt = nextRunMoment.toDate();
                billing.isActive = isActive;
                billing.updatedAt = new Date();

                await billing.save({ session });
                return { cost, billingId: billing._id, nextRunMoment, isActive };
            });

            if (!result) return;
            this.notify.billCostCreated(result.cost as any);
            this.logger.log(
                `Billing ${result.billingId} processed. Next run at ${result.nextRunMoment.format('YYYY-MM-DD')}, active=${result.isActive}`,
            );
        } catch (err) {
            this.logger.error(`Error while processing billing ${due._id}: ${err.message}`, err.stack);
        }
    }

    /**
     * Compute the next run date from the current billing.nextRunAt,
     * using frequency + anchorDayOfMonth (+ anchorMonth for yearly).
     *
     * This is where all the 28/29/30/31 logic lives.
     */
    private computeNextRunDate(
        billing: BillingDocument,
        tz: string,
    ): moment.Moment {
        const current = moment.tz(billing.nextRunAt, tz).startOf('day');
        const anchorDay = billing.anchorDayOfMonth; // 1..31
        const freq = billing.frequency;

        if (freq === BillingFrequency.weekly) {
            return current.clone().add(1, 'week');
        }

        if (freq === BillingFrequency.monthly) {
            const next = current.clone().add(1, 'month');
            const daysInMonth = next.daysInMonth();
            const day = Math.min(anchorDay, daysInMonth);
            return next.date(day);
        }

        if (freq === BillingFrequency.yearly) {
            // Use stored anchorMonth if present, otherwise fallback to month of startDate
            const anchorMonth =
                billing.anchorMonth ??
                (moment.tz(billing.startDate, tz).month() + 1); // 1..12

            const nextYear = current.year() + 1;
            const monthIndex = anchorMonth - 1; // 0..11

            const temp = moment.tz(
                { year: nextYear, month: monthIndex, day: 1 },
                tz,
            );
            const daysInMonth = temp.daysInMonth();
            const day = Math.min(anchorDay, daysInMonth);

            return temp.date(day);
        }

        // Should not happen if DTO + schema are enforced, but fallback anyway
        return current.clone().add(1, 'month');
    }
}
