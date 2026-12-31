// Savings goals: adding, changing and reading them with their forecast.
// The maths lives in ../goal-forecast.ts; this file gathers the person's numbers for it:
//   - pays (paydays ahead), income entered for later, and paydays waiting to be confirmed (7 days)
//   - their share of bills due before the deadlines
//   - their spending pattern (../../spending-pattern): the top of their usual week plus now-and-then spending,
//     and the habits suggestions are made from
// One-off income is never guessed from the past.
// A goal stops collecting money on its date; then it's "Give me more time" (moreTime) or closeGoal.
// Everything is the person's own: their share of costs (as the Costs page shows "your share"),
// income they added, bills they share in.
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { toCents } from 'src/utils';
import { inTransaction } from 'src/common/utils/transaction';
import * as moment from 'moment-timezone';
import { IUser } from 'src/modules/users/user/users.interface';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Goal } from '../goal.model';
import { AddGoalDto, CloseGoalDto, EditGoalDto, GoalAmountDto, GoalMoreTimeDto } from '../goal.validation';
import { DayAmount, estimateSinceCheckpoints, expectedIncome, flowSince, forecastGoals, ForecastInput, daysBetween, gainSince } from '../goal-forecast';
import { patternReadFrom, SpendingPatternService } from 'src/modules/spending-pattern/services/spending-pattern.service';
import { Income, IncomeStatus } from 'src/modules/income/income.model';
import { Pay } from 'src/modules/income/pay.model';
import { addDays, dateToDayKey, dayKeyToDate, isDayKey, paydaysBetween, todayKey } from 'src/modules/income/pay-schedule';
import { Billing } from 'src/modules/billing/billing.model';
import { BillingFrequency } from 'src/modules/billing/billing.interface';

const cents = (amount: number) => toCents(Number(amount));
const dollars = (c: number) => Number(((c ?? 0) / 100).toFixed(2));

/** Unconfirmed paydays older than this aren't mentioned any more */
const UNCONFIRMED_SHOWN_DAYS = 30;
const MAX_GOALS = 10;
/** Finished goals shown at most */
const MAX_FINISHED = 20;
/** How far ahead a goal can be */
const MAX_YEARS_AHEAD = 5;

type CostRow = { _id: Types.ObjectId; date: Date; amountCents: number; sharedBy: Types.ObjectId[]; name: string; category: string; paidBy: Types.ObjectId; billing?: Types.ObjectId | null; createdAt?: Date };

@Injectable()
export class GoalsService {
    constructor(
        @InjectModel(Goal.name) private readonly goalModel: Model<Goal>,
        @InjectModel('Cost') private readonly costModel: Model<any>,
        @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
        @InjectModel(Pay.name) private readonly payModel: Model<Pay>,
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        private readonly patternService: SpendingPatternService,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) {}

    /**
     * Adds to this person's goals take turns: each one writes to the person's row in goallocks first, so two
     * adds at the same moment clash there and MongoDB runs one again (inTransaction), which then counts the
     * goal the other one made. Without it, many adds at once could all count 9 and pass the limit of 10.
     */
    private async lockGoals(userId: Types.ObjectId, session: mongoose.ClientSession) {
        await this.connection.collection('goallocks').updateOne({ _id: userId as any }, { $inc: { n: 1 } }, { session });
    }

    /** Make sure the person's row in goallocks is there (outside the transaction, so it's made only once) */
    private async ensureGoalLock(userId: Types.ObjectId) {
        try {
            await this.connection.collection('goallocks').updateOne({ _id: userId as any }, { $setOnInsert: { n: 0 } }, { upsert: true });
        } catch (err: any) {
            if (err?.code !== 11000) throw err; // made by another add at the same moment: fine
        }
    }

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

    /** One of their goals that's still going (a closed goal can only be deleted) */
    private async mineOpen(id: string, user: IUser) {
        const goal = await this.mine(id, user);
        if (goal.closedAt) throw new BadRequestException('This goal is closed');
        return goal;
    }

    async addGoal(body: AddGoalDto, user: IUser) {
        // Sent again (the first answer got lost, or "Try again"): you already added this one
        const repeat = await this.sameTag(body.clientId, user);
        if (repeat) return repeat;
        this.checkDeadline(body.deadline);
        // More than the goal can't be set aside for it: closing it would pass on only the goal's amount
        if (cents(body.saved ?? 0) > cents(body.target)) {
            throw new BadRequestException("What you have now can't be more than the goal. Raise the goal or lower what you have.");
        }
        const me = new Types.ObjectId(String(user._id));
        await this.ensureGoalLock(me);
        let goal;
        try {
            // Count and add together, taking turns with any other add for this person (see lockGoals)
            goal = await inTransaction(this.connection, async (session) => {
                await this.lockGoals(me, session);
                const count = await this.goalModel.countDocuments({ user: user._id, closedAt: null }).session(session);
                if (count >= MAX_GOALS) throw new BadRequestException(`You can have up to ${MAX_GOALS} goals`);
                const [made] = await this.goalModel.create(
                    [{
                        user: user._id,
                        name: body.name.trim(),
                        targetCents: cents(body.target),
                        deadline: body.deadline,
                        confirmedCents: cents(body.saved ?? 0),
                        checkpoint: todayKey(),
                        checkpointAt: new Date(),
                        toldOn: todayKey(),
                        icon: body.icon ?? null,
                        ...(body.clientId ? { clientId: body.clientId } : {}),
                    }],
                    { session },
                );
                return made;
            });
        } catch (err: any) {
            // The same add arrived twice at the same moment: the other one made it
            if (err?.code === 11000 && body.clientId) {
                const other = await this.sameTag(body.clientId, user);
                if (other) return other;
            }
            throw err;
        }
        return this.getOne(String(goal._id), user);
    }

    /** The goal this person already added with this phone tag, as the list shows it (null if none) */
    private async sameTag(clientId: string | undefined, user: IUser) {
        if (!clientId) return null;
        const goal = await this.goalModel.findOne({ user: user._id, clientId }).lean();
        if (!goal) return null;
        return goal.closedAt ? this.finishedRow(goal) : this.getOne(String(goal._id), user);
    }

    async editGoal(id: string, body: EditGoalDto, user: IUser) {
        const goal = await this.mineOpen(id, user);
        if (body.deadline !== undefined && body.deadline !== goal.deadline) {
            this.checkDeadline(body.deadline);
            // A goal whose date had passed was frozen at what it had: a new date restarts it from there
            if (goal.deadline < todayKey()) await this.restartFromNow(goal, user);
            goal.deadline = body.deadline;
        }
        if (body.name !== undefined) goal.name = body.name.trim();
        if (body.target !== undefined && cents(body.target) !== goal.targetCents) {
            if (cents(body.target) < (goal.confirmedCents ?? 0)) {
                throw new BadRequestException(`The goal can't be less than what you have now (${'$' + dollars(goal.confirmedCents ?? 0).toFixed(2)}). Lower what you have first.`);
            }
            goal.targetCents = cents(body.target);
            goal.notYet = false; // a new amount: ask again once it's there
        }
        if (body.icon !== undefined) goal.icon = body.icon;
        if (body.notYet !== undefined) goal.notYet = body.notYet;
        await goal.save();
        return this.getOne(id, user);
    }

    /**
     * "Update what I have": the person says how much they really have for this goal now. It replaces
     * the estimate and becomes the new starting point; money in and out after today is counted on top.
     * (There's no "add money": the app works that out from income, bills and costs.)
     */
    async setSaved(id: string, body: GoalAmountDto, user: IUser) {
        const goal = await this.mineOpen(id, user);
        // More than the goal can't be set aside for it: closing it would pass on only the goal's amount
        if (cents(body.amount) > goal.targetCents) {
            throw new BadRequestException(`What you have now can't be more than the goal (${'$' + dollars(goal.targetCents).toFixed(2)}). Raise the goal first.`);
        }
        goal.confirmedCents = cents(body.amount);
        goal.checkpoint = todayKey();
        goal.checkpointAt = new Date();
        goal.toldOn = todayKey();
        await goal.save();
        return this.getOne(id, user);
    }

    /** Start this goal's count again from today, from what it has now (nothing counted twice) */
    private async restartFromNow(goal: any, user: IUser) {
        const now = await this.getOne(String(goal._id), user);
        goal.confirmedCents = cents(now.saved);
        goal.checkpoint = todayKey();
        goal.checkpointAt = new Date();
    }

    /**
     * "Give me more time": a new date, usually after the old one passed. It keeps what it had and starts
     * collecting again from today.
     */
    async moreTime(id: string, body: GoalMoreTimeDto, user: IUser) {
        const goal = await this.mineOpen(id, user);
        this.checkDeadline(body.deadline);
        await this.restartFromNow(goal, user);
        goal.deadline = body.deadline;
        await goal.save();
        return this.getOne(id, user);
    }

    /**
     * "Close this goal" (reached, or the date passed and they're done with it). It stops taking money and
     * moves to "Finished goals" with what it had.
     *   kept = false: they spent it (bought the thing). That money's gone; the other goals stay as they are.
     *   kept = true: they still have it. It goes to their goals still going, soonest first, up to what each needs.
     * Either way the other goals restart their count from today at what they have now, so the closed
     * goal's share isn't handed out again.
     */
    async closeGoal(id: string, body: CloseGoalDto, user: IUser) {
        const goal = await this.mineOpen(id, user);
        const today = todayKey();
        const { goals: now } = await this.listGoals(user);
        const closing = now.find((g) => g._id === id);
        if (!closing) throw new NotFoundException('Goal not found');
        let toShare = body.kept ? cents(closing.saved) : 0;

        const others = await this.goalModel.find({ user: user._id, closedAt: null, _id: { $ne: goal._id } });
        const byId = new Map(now.map((g) => [g._id, g]));
        others.sort((a, b) => a.deadline.localeCompare(b.deadline) || a.createdAt.getTime() - b.createdAt.getTime());
        for (const o of others) {
            o.confirmedCents = cents(byId.get(String(o._id))?.saved ?? 0);
            o.checkpoint = today;
            o.checkpointAt = new Date();
            // Money they still have goes to goals still collecting (not ones whose date passed)
            if (toShare > 0 && o.deadline >= today) {
                const give = Math.min(toShare, Math.max(0, o.targetCents - o.confirmedCents));
                o.confirmedCents += give;
                toShare -= give;
            }
        }
        await Promise.all(others.map((o) => o.save()));

        goal.closedAt = new Date();
        goal.outcome = body.kept ? 'kept' : 'spent';
        goal.closedSavedCents = cents(closing.saved);
        await goal.save();
        return this.finishedRow(goal.toObject());
    }

    private finishedRow(g: any) {
        const saved = g.closedSavedCents ?? 0;
        return {
            _id: String(g._id),
            name: g.name,
            icon: g.icon ?? null,
            target: dollars(g.targetCents),
            saved: dollars(saved),
            deadline: g.deadline,
            closedAt: g.closedAt,
            outcome: g.outcome,
            /** Had the full amount when closed */
            reached: saved >= g.targetCents,
        };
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
        const all = await this.goalModel.find({ user: user._id }).lean();
        const goals = all.filter((g) => !g.closedAt);
        const finished = all
            .filter((g) => g.closedAt)
            .sort((a, b) => new Date(b.closedAt!).getTime() - new Date(a.closedAt!).getTime())
            .slice(0, MAX_FINISHED)
            .map((g) => this.finishedRow(g));
        const today = todayKey();
        const me = new Types.ObjectId(String(user._id));

        if (!goals.length) return { goals: [], finished, summary: null };

        const lastDeadline = goals.reduce((m, g) => (g.deadline > m ? g.deadline : m), today);
        // Look a year past the last deadline, for "you'll get there on …" when it's late
        const horizon = addDays(lastDeadline, 365);
        const earliestCheckpoint = goals.reduce((m, g) => (g.checkpoint < m ? g.checkpoint : m), today);

        // History: up to the last 90 days before today (read further back if a goal's checkpoint is older)
        // (the spending pattern's 12 complete weeks)
        const windowStart = patternReadFrom(today);
        // (the checkpoint day itself too: what was entered after the checkpoint moment counts)
        const readFrom = windowStart < earliestCheckpoint ? windowStart : earliestCheckpoint;
        const readFromDate = dayKeyToDate(readFrom);
        const readToDate = dayKeyToDate(addDays(today, 1));

        const [bills, pays, futureIncome, pastIncome, costs] = await Promise.all([
            // Bills you share in (ended ones too: their past costs still need telling apart from spending)
            this.billingModel.find({ sharedBy: me }).lean(),
            this.payModel.find({ user: me }).lean(),
            // Not received yet: entered for later, or waiting to be confirmed
            this.incomeModel
                .find({
                    addedBy: me,
                    status: IncomeStatus.pending,
                    date: { $gte: dayKeyToDate(addDays(today, -UNCONFIRMED_SHOWN_DAYS)), $lt: dayKeyToDate(addDays(horizon, 1)) },
                })
                .select({ date: 1, amountCents: 1, name: 1 })
                .lean(),
            this.incomeModel
                .find({ addedBy: me, status: IncomeStatus.confirmed, date: { $gte: readFromDate, $lt: readToDate } })
                .select({ date: 1, amountCents: 1, pay: 1, updatedAt: 1 })
                .lean(),
            this.costModel
                .find({ sharedBy: me, date: { $gte: readFromDate, $lt: readToDate } })
                .select({ date: 1, amountCents: 1, sharedBy: 1, name: 1, category: 1, paidBy: 1, billing: 1, createdAt: 1 })
                .lean<CostRow[]>(),
        ]);

        const shareOf = (c: { amountCents: number; sharedBy: any[] }) =>
            Math.round(c.amountCents / Math.max(1, (c.sharedBy ?? []).length));

        // History starts at whichever came first: joining, or the oldest cost or income entered
        // (people often add older costs when they start), never more than 12 weeks back
        const joined = (user as any).createdAt ? dateToDayKey((user as any).createdAt) : windowStart;
        let historyFrom = joined;
        for (const r of [...costs, ...pastIncome]) {
            const day = dateToDayKey(r.date);
            if (day < historyFrom) historyFrom = day;
        }
        if (historyFrom < windowStart) historyFrom = windowStart;
        const historyDays = Math.max(0, daysBetween(historyFrom, today));

        // Spending pattern: your share of costs, bills left out (the same one the dashboard shows)
        const oldestIncomeDay = pastIncome
            .map((i: any) => dateToDayKey(i.date))
            .filter((d) => d >= windowStart)
            .reduce<string | null>((m, d) => (!m || d < m ? d : m), null);
        const pattern = await this.patternService.fromRows(user, today, {
            costs: costs.filter((c) => dateToDayKey(c.date) >= windowStart),
            bills: bills as any[],
            oldestIncomeDay,
        });

        // Money ahead: income not received yet (passed-but-unconfirmed paydays count for 7 days), then
        // paydays the pays will make
        const pending = futureIncome.map((i: any) => ({ id: String(i._id), name: i.name ?? null, day: dateToDayKey(i.date), cents: i.amountCents }));
        // A passed payday from before the last "Update what I have" is already in what they said they have
        const toldOn = all.reduce<string | null>((m, g) => {
            const told = g.toldOn ?? g.checkpoint;
            return !m || told > m ? told : m;
        }, null);
        const expected = expectedIncome(pending, today, toldOn);
        const incomeEvents: DayAmount[] = expected.events;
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
            spendPerDayCents: pattern.planning.perDayCents,
            habits: pattern.categories,
            incomeEvents,
            billEvents,
        };

        // Money in and out, by day, with when it was entered (for the checkpoint day: only what came after counts).
        // Confirmed income in (when it was confirmed), your share of costs out (when it was added).
        const flows = [
            ...pastIncome.map((i: any) => ({ day: dateToDayKey(i.date), at: i.updatedAt ? new Date(i.updatedAt).getTime() : null, cents: i.amountCents })),
            ...costs.map((c) => ({ day: dateToDayKey(c.date), at: c.createdAt ? new Date(c.createdAt).getTime() : null, cents: -shareOf(c) })),
        ];
        const gainBetween = (from: string, to: string, fromAt: number | null) => gainSince(flows, from, to, fromAt);
        const withIds = goals.map((g) => ({
            id: String(g._id),
            targetCents: g.targetCents,
            deadline: g.deadline,
            confirmedCents: g.confirmedCents,
            checkpoint: g.checkpoint,
            checkpointAt: g.checkpointAt ?? null,
            createdAt: g.createdAt,
            savedCents: g.confirmedCents,
        }));
        const estimates = estimateSinceCheckpoints(withIds, gainBetween, today);

        // Money in the bars stays there, so a bill or a bad week since then has to be made up from what
        // comes in next before goals get more: the forecast takes it off today (the most any goal's stretch
        // is behind, once, as the stretches share the same money)
        let makeUp = 0;
        for (const g of withIds) {
            if (g.deadline < today) continue;
            const at = g.checkpointAt ? new Date(g.checkpointAt).getTime() : null;
            const { gain, net } = flowSince(flows, g.checkpoint, today, at);
            makeUp = Math.max(makeUp, gain - net);
        }
        if (makeUp > 0) billEvents.push({ day: today, cents: makeUp });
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
                    saved: dollars(Math.max(0, Math.min(g.savedCents, g.targetCents))),
                    savedConfirmed: dollars(g.confirmedCents),
                    savedEstimated: dollars(estimates.get(g.id) ?? 0),
                    checkpoint: g.checkpoint,
                    state: f.state,
                    projected: dollars(f.projectedCents),
                    gap: dollars(f.gapCents),
                    reachDate: f.reachDate,
                    daysLeft: f.daysLeft,
                    weeklyAllowance: dollars(f.weeklyAllowanceCents),
                    /** Old halving suggestions: always empty now (older app versions show nothing) */
                    ways: [] as { category: string; weekly: number; saves: number }[],
                    /** Things they could do, biggest first (short goals only) */
                    suggestions: f.suggestions.map((w) => ({ kind: w.kind, category: w.category, name: w.name, each: dollars(w.eachCents), saves: dollars(w.savesCents) })),
                    stillToFind: dollars(f.stillToFindCents),
                    /** Short: a date to move it to that gets it there and keeps the other goals where they are */
                    moveTo: f.moveTo,
                    /** Put this much aside from each pay to get there (null with no pay before its date) */
                    perPay: f.perPayCents == null ? null : dollars(f.perPayCents),
                    paysLeft: f.paysLeft,
                    notYet: !!doc.notYet,
                    /** The phone's tag when that phone added it: the card it showed while saving stays put */
                    clientId: doc.clientId ?? null,
                    createdAt: doc.createdAt,
                };
            })
            .sort((a, b) => a.deadline.localeCompare(b.deadline));

        const open = result.filter((g) => g.state !== 'reached' && g.state !== 'past');
        return {
            goals: result,
            /** Closed goals, latest first */
            finished,
            summary: {
                /** Everyday spending a week that keeps every goal on course */
                weeklyAllowance: open.length ? Math.min(...open.map((g) => g.weeklyAllowance)) : null,
                usualWeeklySpend: dollars(pattern.usualWeek?.typicalCents ?? 0),
                /** Usual spending outside bills, from the spending pattern (null figures while it's still learning) */
                spending: {
                    status: pattern.status,
                    weekly: dollars(pattern.usualWeek?.typicalCents ?? Math.round(pattern.planning.perDayCents * 7)),
                    low: pattern.usualWeek ? dollars(pattern.usualWeek.lowCents) : null,
                    high: pattern.usualWeek ? dollars(pattern.usualWeek.highCents) : null,
                    nowAndThenWeekly: dollars(pattern.nowAndThenWeeklyCents),
                    /** What goals plan with: the top of the usual week plus now-and-then, a week */
                    planWeekly: dollars(Math.round(pattern.planning.perDayCents * 7)),
                    weeksUsed: pattern.normalWeeks,
                },
                /** Paydays that passed without being confirmed; `counted` while still in the forecast (7 days) */
                unconfirmedIncome: expected.unconfirmed
                    .sort((a, b) => b.day.localeCompare(a.day))
                    .map((u) => ({ _id: u.id, name: u.name, date: u.day, amount: dollars(u.cents), counted: u.counted })),
                historyDays,
                /** Spent more than came in since the goals' starts: comes off what comes in next before goals get more */
                toMakeUp: dollars(makeUp),
                /** Under two normal weeks the numbers are a rough guess */
                confidence: pattern.planning.rough ? ('low' as const) : ('normal' as const),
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
