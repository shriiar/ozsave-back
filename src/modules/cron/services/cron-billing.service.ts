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


    private async processSingleBilling(billing: BillingDocument, today: moment.Moment) {
        const session = await this.connection.startSession();
        const tz = DEFAULT_TIMEZONE;

        try {
            session.startTransaction();

            // Idempotency: if lastRunAt is already today, skip
            if (
                billing.lastRunAt &&
                moment.tz(billing.lastRunAt, tz).isSame(today, 'day')
            ) {
                this.logger.warn(
                    `Billing ${billing._id} already processed for ${today.format(
                        'YYYY-MM-DD',
                    )}, skipping`,
                );
                await session.abortTransaction();
                return;
            }

            this.logger.log(
                `Processing billing ${billing._id} for ${billing.house ? `house ${billing.house}` : 'a person (no house)'}`,
            );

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
                // a bill only for the person who pays it makes a personal cost (no house), like any other cost
                house:
                    billing.sharedBy.length === 1 && new Types.ObjectId(billing.sharedBy[0] as any).equals(billing.paidBy as any)
                        ? null
                        : billing.house,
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
            // await this.analyticsService.onCostAdd(
            //     {
            //         house: cost.house,
            //         paidBy: cost.paidBy,
            //         date: cost.date,
            //         amountCents: cost.amountCents,
            //     },
            //     session,
            // );

            // analytics
            await this.userCostAnalyticsService.onCostAdd(
                {
                    userId: cost.paidBy,       // analytics tied to payer
                    houseId: cost.house,
                    amountCents: cost.amountCents,
                    category: cost.category,
                    date: cost.date,
                    // tags: cost.tags ?? [],      // once you add tags to cost
                    // source: cost.source ?? undefined,
                },
                session,
            );

            // 4) Move billing to next run
            const nextRunMoment = this.computeNextRunDate(billing, tz);

            // Handle endDate: if nextRun is after endDate, deactivate
            let isActive = billing.isActive;
            if (billing.endDate) {
                const end = moment.tz(billing.endDate, tz).startOf('day');
                if (nextRunMoment.isAfter(end, 'day')) {
                    isActive = false;
                    this.logger.log(
                        `Deactivating billing ${billing._id} because endDate reached`,
                    );
                }
            }

            billing.lastRunAt = today.toDate();
            billing.nextRunAt = nextRunMoment.toDate();
            billing.isActive = isActive;
            billing.updatedAt = new Date();

            await billing.save({ session });

            await session.commitTransaction();
            this.notify.billCostCreated(cost as any);

            this.logger.log(
                `Billing ${billing._id} processed. Next run at ${nextRunMoment.format(
                    'YYYY-MM-DD',
                )}, active=${isActive}`,
            );
        } catch (err) {
            this.logger.error(
                `Error while processing billing ${billing._id}: ${err.message}`,
                err.stack,
            );
            await session.abortTransaction();
        } finally {
            session.endSession();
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
