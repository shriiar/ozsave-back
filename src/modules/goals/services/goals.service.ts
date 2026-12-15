// Savings goals: adding, changing and reading them with their forecast.
// The maths lives in ../goal-forecast.ts; this file gathers the person's numbers for it:
//   - pays (paydays ahead) and income entered for later
//   - their share of bills due before the deadlines
//   - their usual spending and one-off income over the last 90 days
// Everything is the person's own: their share of costs (as the Costs page shows "your share"),
// income they added, bills they share in.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import * as moment from 'moment-timezone';
import { IUser } from 'src/modules/users/user/users.interface';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Goal } from '../goal.model';
import { AddGoalDto, EditGoalDto, GoalAmountDto } from '../goal.validation';
import {
    DayAmount,
    estimateSinceCheckpoints,
    forecastGoals,
    ForecastInput,
    MIN_HISTORY_DAYS,
    daysBetween,
} from '../goal-forecast';
import { Income, IncomeStatus } from 'src/modules/income/income.model';
import { Pay } from 'src/modules/income/pay.model';
import { addDays, dateToDayKey, dayKeyToDate, isDayKey, paydaysBetween, todayKey } from 'src/modules/income/pay-schedule';
import { Billing } from 'src/modules/billing/billing.model';
import { BillingFrequency } from 'src/modules/billing/billing.interface';

const cents = (amount: number) => Math.round(Number(Number(amount).toFixed(2)) * 100);
const dollars = (c: number) => Number(((c ?? 0) / 100).toFixed(2));

/** Days of history the usual spending and income come from */
const HISTORY_DAYS = 90;
/** Averages never divide by less than this, so a first big shop doesn't look like a habit */
const MIN_DIVISOR_DAYS = 7;
const MAX_GOALS = 10;
/** How far ahead a goal can be */
const MAX_YEARS_AHEAD = 5;

type CostRow = { date: Date; amountCents: number; sharedBy: Types.ObjectId[]; name: string; category: string; paidBy: Types.ObjectId };

@Injectable()
export class GoalsService {
    constructor(
        @InjectModel(Goal.name) private readonly goalModel: Model<Goal>,
        @InjectModel('Cost') private readonly costModel: Model<any>,
        @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
        @InjectModel(Pay.name) private readonly payModel: Model<Pay>,
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
    ) {}

    /* ---------- changing goals ---------- */

    private checkDeadline(deadline: string) {
        const today = todayKey();
        if (!isDayKey(deadline)) throw new BadRequestException('The date must look like 2027-03-01');
        if (deadline <= today) throw new BadRequestException('Pick a date after today');
        if (deadline > addDays(today, 366 * MAX_YEARS_AHEAD)) throw new BadRequestException('Pick a date within 5 years');
    }

    private async mine(id: string, user: IUser) {
        if (!Types.ObjectId.isValid(id)) throw new NotFoundException('Goal not found');
        const goal = await this.goalModel.findOne({ _id: id, user: user._id });
        if (!goal) throw new NotFoundException('Goal not found');
        return goal;
    }

    async addGoal(body: AddGoalDto, user: IUser) {
        this.checkDeadline(body.deadline);
        const count = await this.goalModel.countDocuments({ user: user._id });
        if (count >= MAX_GOALS) throw new BadRequestException(`You can have up to ${MAX_GOALS} goals`);
        const goal = await this.goalModel.create({
            user: user._id,
            name: body.name.trim(),
            targetCents: cents(body.target),
            deadline: body.deadline,
            confirmedCents: cents(body.saved ?? 0),
            checkpoint: todayKey(),
            icon: body.icon ?? null,
        });
        return this.getOne(String(goal._id), user);
    }

    async editGoal(id: string, body: EditGoalDto, user: IUser) {
        const goal = await this.mine(id, user);
        if (body.deadline !== undefined && body.deadline !== goal.deadline) {
            this.checkDeadline(body.deadline);
            goal.deadline = body.deadline;
        }
        if (body.name !== undefined) goal.name = body.name.trim();
        if (body.target !== undefined) goal.targetCents = cents(body.target);
        if (body.icon !== undefined) goal.icon = body.icon;
        await goal.save();
        return this.getOne(id, user);
    }

    /** "I put $200 aside": on top of what it shows now (estimate included), then counting starts again */
    async addMoney(id: string, body: GoalAmountDto, user: IUser) {
        const shown = await this.getOne(id, user);
        const goal = await this.mine(id, user);
        goal.confirmedCents = cents(shown.saved) + cents(body.amount);
        goal.checkpoint = todayKey();
        await goal.save();
        return this.getOne(id, user);
    }

    /** "I've actually saved $X": replaces the estimate */
    async setSaved(id: string, body: GoalAmountDto, user: IUser) {
        const goal = await this.mine(id, user);
        goal.confirmedCents = cents(body.amount);
        goal.checkpoint = todayKey();
        await goal.save();
        return this.getOne(id, user);
    }

    async deleteGoal(id: string, user: IUser) {
        const goal = await this.mine(id, user);
        await goal.deleteOne();
        return { _id: id };
    }

    /* ---------- reading goals with their forecast ---------- */

    private async getOne(id: string, user: IUser) {
        const { goals } = await this.listGoals(user);
        const found = goals.find((g) => g._id === id);
        if (!found) throw new NotFoundException('Goal not found');
        return found;
    }

    async listGoals(user: IUser) {
        const goals = await this.goalModel.find({ user: user._id }).lean();
        const today = todayKey();
        const me = new Types.ObjectId(String(user._id));

        if (!goals.length) return { goals: [], summary: null };

        const lastDeadline = goals.reduce((m, g) => (g.deadline > m ? g.deadline : m), today);
        // Look a year past the last deadline, for "you'll get there on …" when it's late
        const horizon = addDays(lastDeadline, 365);
        const earliestCheckpoint = goals.reduce((m, g) => (g.checkpoint < m ? g.checkpoint : m), today);

        // History: up to the last 90 days before today (read further back if a goal's checkpoint is older)
        const windowStart = addDays(today, -HISTORY_DAYS);
        const readFrom = windowStart < earliestCheckpoint ? windowStart : addDays(earliestCheckpoint, 1);

        const [bills, pays, futureIncome, pastIncome, costs] = await Promise.all([
            // Bills you share in (ended ones too: their past costs still need telling apart from spending)
            this.billingModel.find({ sharedBy: me }).lean(),
            this.payModel.find({ user: me }).lean(),
            // Not received yet: entered for later, or waiting to be confirmed (they most likely came)
            this.incomeModel
                .find({ addedBy: me, status: IncomeStatus.pending, date: { $lt: dayKeyToDate(addDays(horizon, 1)) } })
                .select({ date: 1, amountCents: 1 })
                .lean(),
            this.incomeModel
                .find({ addedBy: me, status: IncomeStatus.confirmed, date: { $gte: dayKeyToDate(readFrom), $lt: dayKeyToDate(addDays(today, 1)) } })
                .select({ date: 1, amountCents: 1, pay: 1 })
                .lean(),
            this.costModel
                .find({ sharedBy: me, date: { $gte: dayKeyToDate(readFrom), $lt: dayKeyToDate(addDays(today, 1)) } })
                .select({ date: 1, amountCents: 1, sharedBy: 1, name: 1, category: 1, paidBy: 1 })
                .lean<CostRow[]>(),
        ]);

        const shareOf = (c: { amountCents: number; sharedBy: any[] }) =>
            Math.round(c.amountCents / Math.max(1, (c.sharedBy ?? []).length));

        // The averages start at whichever came first: joining, or the oldest cost or income entered
        // (people often add older costs when they start), never more than 90 days back
        const joined = (user as any).createdAt ? dateToDayKey((user as any).createdAt) : windowStart;
        let historyFrom = joined;
        for (const r of [...costs, ...pastIncome]) {
            const day = dateToDayKey(r.date);
            if (day < historyFrom) historyFrom = day;
        }
        if (historyFrom < windowStart) historyFrom = windowStart;
        const historyDays = Math.max(0, daysBetween(historyFrom, today));
        const divisor = Math.max(MIN_DIVISOR_DAYS, historyDays);

        // Costs a bill made: same name and amount as one of your bills
        const billKeys = new Set(bills.map((b: any) => `${String(b.name).trim().toLowerCase()}|${b.amountCents}`));
        const isFromBill = (c: CostRow) => billKeys.has(`${String(c.name).trim().toLowerCase()}|${c.amountCents}`);

        // Usual spending and one-off income (history window only)
        let spendCents = 0;
        const byCategory: Record<string, number> = {};
        for (const c of costs) {
            const day = dateToDayKey(c.date);
            if (day < historyFrom || day >= today || isFromBill(c)) continue;
            const share = shareOf(c);
            spendCents += share;
            byCategory[c.category] = (byCategory[c.category] ?? 0) + share;
        }
        let otherIncomeCents = 0;
        for (const i of pastIncome) {
            const day = dateToDayKey(i.date);
            if (day < historyFrom || day >= today || i.pay) continue;
            otherIncomeCents += i.amountCents;
        }
        const spendByCategoryPerDayCents: Record<string, number> = {};
        for (const [k, v] of Object.entries(byCategory)) spendByCategoryPerDayCents[k] = v / divisor;

        // Money ahead
        const incomeEvents: DayAmount[] = futureIncome.map((i) => ({ day: dateToDayKey(i.date), cents: i.amountCents }));
        for (const p of pays) {
            const from = addDays(p.generatedThrough, 1);
            for (const day of paydaysBetween(p, from > today ? from : today, horizon)) incomeEvents.push({ day, cents: p.amountCents });
        }
        const billEvents: DayAmount[] = [];
        for (const b of bills as any[]) {
            if (!b.isActive) continue;
            const sharers = (b.sharedBy ?? []).map(String);
            if (!sharers.includes(String(me))) continue;
            const share = Math.round(b.amountCents / sharers.length);
            for (const day of this.billDays(b, today, horizon)) billEvents.push({ day, cents: share });
        }

        const input: ForecastInput = {
            today,
            historyDays,
            spendPerDayCents: spendCents / divisor,
            spendByCategoryPerDayCents,
            otherIncomePerDayCents: otherIncomeCents / divisor,
            incomeEvents,
            billEvents,
        };

        // What's been set aside since each goal's checkpoint: income in, your share of costs out
        const netSince = (checkpoint: string) => {
            let net = 0;
            for (const i of pastIncome) if (dateToDayKey(i.date) > checkpoint) net += i.amountCents;
            for (const c of costs) if (dateToDayKey(c.date) > checkpoint) net -= shareOf(c);
            return net;
        };
        const withIds = goals.map((g) => ({
            id: String(g._id),
            targetCents: g.targetCents,
            deadline: g.deadline,
            confirmedCents: g.confirmedCents,
            checkpoint: g.checkpoint,
            createdAt: g.createdAt,
            savedCents: g.confirmedCents,
        }));
        const estimates = estimateSinceCheckpoints(withIds, netSince);
        for (const g of withIds) g.savedCents = g.confirmedCents + (estimates.get(g.id) ?? 0);

        const forecasts = new Map(forecastGoals(input, withIds).map((f) => [f.id, f]));

        const result = withIds
            .map((g) => {
                const doc = goals.find((x) => String(x._id) === g.id)!;
                const f = forecasts.get(g.id)!;
                return {
                    _id: g.id,
                    name: doc.name,
                    icon: doc.icon ?? null,
                    target: dollars(g.targetCents),
                    deadline: g.deadline,
                    saved: dollars(Math.min(g.savedCents, g.targetCents)),
                    savedConfirmed: dollars(g.confirmedCents),
                    savedEstimated: dollars(estimates.get(g.id) ?? 0),
                    checkpoint: g.checkpoint,
                    state: f.state,
                    projected: dollars(f.projectedCents),
                    gap: dollars(f.gapCents),
                    reachDate: f.reachDate,
                    daysLeft: f.daysLeft,
                    weeklyAllowance: dollars(f.weeklyAllowanceCents),
                    ways: f.ways.map((w) => ({ category: w.category, weekly: dollars(w.weeklyCents), saves: dollars(w.savesCents) })),
                    stillToFind: dollars(f.stillToFindCents),
                    createdAt: doc.createdAt,
                };
            })
            .sort((a, b) => a.deadline.localeCompare(b.deadline));

        const open = result.filter((g) => g.state !== 'reached' && g.state !== 'past');
        return {
            goals: result,
            summary: {
                /** Everyday spending a week that keeps every goal on course */
                weeklyAllowance: open.length ? Math.min(...open.map((g) => g.weeklyAllowance)) : null,
                usualWeeklySpend: dollars(input.spendPerDayCents * 7),
                historyDays,
                /** Under two weeks of history the numbers are a rough guess */
                confidence: historyDays < MIN_HISTORY_DAYS ? 'low' : 'normal',
            },
        };
    }

    /** Days a bill runs from `from` to `to`, both included (same rules as the billing cron) */
    private billDays(b: any, from: string, to: string): string[] {
        const tz = DEFAULT_TIMEZONE;
        const out: string[] = [];
        const lastRun = b.lastRunAt ? moment.tz(b.lastRunAt, tz).format('YYYY-MM-DD') : null;
        const end = b.endDate ? moment.tz(b.endDate, tz).format('YYYY-MM-DD') : null;
        let cur = moment.tz(b.nextRunAt, tz).startOf('day');
        for (let i = 0; i < 600; i++) {
            const day = cur.format('YYYY-MM-DD');
            if (day > to || (end && day > end)) break;
            if (day >= from && day !== lastRun) out.push(day);
            if (b.frequency === BillingFrequency.weekly) cur = cur.clone().add(1, 'week');
            else if (b.frequency === BillingFrequency.yearly) {
                const anchorMonth = b.anchorMonth ?? moment.tz(b.startDate, tz).month() + 1;
                const next = moment.tz({ year: cur.year() + 1, month: anchorMonth - 1, day: 1 }, tz);
                cur = next.date(Math.min(b.anchorDayOfMonth ?? cur.date(), next.daysInMonth()));
            } else {
                const next = cur.clone().add(1, 'month');
                cur = next.date(Math.min(b.anchorDayOfMonth ?? cur.date(), next.daysInMonth()));
            }
        }
        return out;
    }
}
