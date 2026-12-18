// Spending pattern: gathers the person's numbers for the maths in ../spending-pattern.ts, keeps what they
// told us (light weeks, one-offs), and gives the dashboard its view. Goals use the same pattern, so the
// dashboard and goals never disagree.
// Everything is the person's own: their share of costs (as the Costs page shows "your share"), costs made
// by bills left out (bills are counted on their own days).
import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { IUser } from 'src/modules/users/user/users.interface';
import { Income, IncomeStatus } from 'src/modules/income/income.model';
import { Billing } from 'src/modules/billing/billing.model';
import { addDays, dateToDayKey, dayKeyToDate, isDayKey, todayKey } from 'src/modules/income/pay-schedule';
import { normalizeName, PATTERN_WEEKS, PatternCost, PatternInput, spendingPattern, SpendingPattern, weekStartOf } from '../spending-pattern';
import { SpendingPatternNote } from '../spending-pattern-note.model';
import { OneOffChoiceDto, WeekAnswerDto } from '../spending-pattern.validation';

const cents = (amount: number) => Math.round(Number(Number(amount).toFixed(2)) * 100);
const dollars = (c: number) => Number(((c ?? 0) / 100).toFixed(2));

/** Add Cost name hints: names from this far back */
const NAME_DAYS = 180;
const MAX_NAMES = 50;

export type PatternCostRow = {
    _id: Types.ObjectId;
    date: Date;
    amountCents: number;
    sharedBy: Types.ObjectId[];
    name: string;
    category: string;
    billing?: Types.ObjectId | null;
};

/** The first day the pattern reads costs from: the Monday 12 complete weeks before this week */
export const patternReadFrom = (today: string) => addDays(weekStartOf(today), -7 * PATTERN_WEEKS);

/** The person's share of a cost */
export const shareOf = (c: { amountCents: number; sharedBy: any[] }) => Math.round(c.amountCents / Math.max(1, (c.sharedBy ?? []).length));

/**
 * Costs a bill made. Newer ones point at their bill; older ones are told by the name of one of your bills,
 * whatever the amount (a bill's price changes, its old payments are still bills). Bills are never everyday
 * spending, so they never show up as something to cut back on.
 */
export function billCostTest(bills: { name: string }[]) {
    const names = new Set(bills.map((b) => normalizeName(b.name)).filter(Boolean));
    return (c: { billing?: unknown; name: string }) => !!c.billing || names.has(normalizeName(c.name));
}

@Injectable()
export class SpendingPatternService {
    constructor(
        @InjectModel('Cost') private readonly costModel: Model<any>,
        @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        @InjectModel(SpendingPatternNote.name) private readonly noteModel: Model<SpendingPatternNote>,
    ) {}

    /* ---------- working it out ---------- */

    /**
     * The pattern from numbers already read (goals read costs and bills anyway).
     * `costs`: the person's costs from at least patternReadFrom(today); `oldestIncomeDay`: their oldest
     * confirmed income in that window, if any (people often add older things when they start).
     */
    async fromRows(
        user: IUser,
        today: string,
        rows: { costs: PatternCostRow[]; bills: { name: string }[]; oldestIncomeDay: string | null },
    ): Promise<SpendingPattern> {
        const readFrom = patternReadFrom(today);
        const isFromBill = billCostTest(rows.bills);
        const costs: PatternCost[] = rows.costs
            .filter((c) => !isFromBill(c))
            .map((c) => ({ id: String(c._id), day: dateToDayKey(c.date), cents: shareOf(c), category: c.category, name: c.name ?? '' }));

        // History starts at whichever came first: joining, or the oldest cost or income entered
        const joined = (user as any).createdAt ? dateToDayKey((user as any).createdAt) : readFrom;
        let historyFrom = joined;
        for (const day of [...costs.map((c) => c.day), rows.oldestIncomeDay]) if (day && day < historyFrom) historyFrom = day;
        if (historyFrom < readFrom) historyFrom = readFrom;

        const note = await this.noteModel.findOne({ user: user._id }).lean();
        const input: PatternInput = {
            costs,
            today,
            historyFrom,
            answers: (note?.weeks ?? []).map((w) => ({ weekStart: w.weekStart, answer: w.answer, cents: w.amountCents })),
            oneOffChoices: (note?.oneOffs ?? []).map((o) => ({ costId: String(o.cost), counted: o.counted })),
        };
        return spendingPattern(input);
    }

    /** The pattern, reading everything it needs */
    async forUser(user: IUser, today = todayKey()): Promise<SpendingPattern> {
        const me = new Types.ObjectId(String(user._id));
        const from = dayKeyToDate(patternReadFrom(today));
        const to = dayKeyToDate(addDays(today, 1));
        const [costs, bills, oldestIncome] = await Promise.all([
            this.costModel
                .find({ sharedBy: me, date: { $gte: from, $lt: to } })
                .select({ date: 1, amountCents: 1, sharedBy: 1, name: 1, category: 1, billing: 1 })
                .lean<PatternCostRow[]>(),
            // Ended bills too: their past costs still need telling apart from spending
            this.billingModel.find({ sharedBy: me }).select({ name: 1 }).lean(),
            this.incomeModel
                .findOne({ addedBy: me, status: IncomeStatus.confirmed, date: { $gte: from, $lt: to } })
                .sort({ date: 1 })
                .select({ date: 1 })
                .lean(),
        ]);
        return this.fromRows(user, today, {
            costs,
            bills: bills as any[],
            oldestIncomeDay: oldestIncome ? dateToDayKey((oldestIncome as any).date) : null,
        });
    }

    /** What the dashboard card and the pattern page show, in dollars */
    async view(user: IUser) {
        const p = await this.forUser(user);
        return {
            status: p.status,
            /** Weeks the usual is based on */
            normalWeeks: p.normalWeeks,
            weeksLooked: p.weeksLooked,
            lastLoggedDay: p.lastLoggedDay,
            /** Every-week spending in a usual week: the middle half of normal weeks (lowest to highest under 5) */
            usualWeek: p.usualWeek ? { low: dollars(p.usualWeek.lowCents), typical: dollars(p.usualWeek.typicalCents), high: dollars(p.usualWeek.highCents) } : null,
            /** Now-and-then spending, spread per week */
            nowAndThenWeekly: dollars(p.nowAndThenWeeklyCents),
            categories: p.categories.map((c) => ({
                category: c.category,
                kind: c.kind,
                weekly: dollars(c.weeklyCents),
                weeklyHigh: dollars(c.weeklyHighCents),
                timesPerWeek: c.timesPerWeek,
                typicalCost: dollars(c.typicalCents),
                everyWeeks: c.everyWeeks,
                topName: c.topName,
            })),
            oneOffs: p.oneOffs.map((o) => ({ _id: o.costId, name: o.name, category: o.category, date: o.day, amount: dollars(o.cents), counted: o.counted })),
            thisWeek: {
                from: p.thisWeek.from,
                to: p.thisWeek.to,
                spent: dollars(p.thisWeek.spentCents),
                expectedByToday: p.thisWeek.expectedByToday
                    ? { low: dollars(p.thisWeek.expectedByToday.lowCents), high: dollars(p.thisWeek.expectedByToday.highCents) }
                    : null,
                pace: p.thisWeek.pace,
                above: p.thisWeek.above.map((a) => ({ category: a.category, spent: dollars(a.spentCents), usual: dollars(a.usualCents) })),
                oneOffs: p.thisWeek.oneOffs.map((o) => ({ _id: o.costId, name: o.name, amount: dollars(o.cents) })),
                nowAndThen: dollars(p.thisWeek.nowAndThenCents),
            },
            /** Last week looked light: ask "Was it a normal week?" once */
            check: p.check,
            /** Logged about a month apart for about the same amount: "Add it as a bill?" */
            looksMonthly: p.looksMonthly.map((m) => ({ name: m.name, category: m.category, amount: dollars(m.cents), lastDate: m.lastDay })),
        };
    }

    /* ---------- what the person tells us ---------- */

    /** "Was it a normal week?" Quiet week / Missed some / Add what I missed */
    async answerWeek(user: IUser, weekStart: string, body: WeekAnswerDto) {
        const today = todayKey();
        if (!isDayKey(weekStart) || weekStartOf(weekStart) !== weekStart) throw new BadRequestException('Pick the Monday the week starts on');
        if (weekStart >= weekStartOf(today)) throw new BadRequestException("This week isn't over yet");
        if (weekStart < patternReadFrom(today)) throw new BadRequestException('That week is too long ago to matter');
        if (body.answer === 'added' && !body.amount) throw new BadRequestException('Add about how much was missed');
        const week = { weekStart, answer: body.answer, amountCents: body.answer === 'added' ? cents(body.amount!) : 0 };
        await this.noteModel.updateOne({ user: user._id }, { $pull: { weeks: { weekStart } } }, { upsert: true });
        await this.noteModel.updateOne({ user: user._id }, { $push: { weeks: week } });
        // Weeks too old to matter any more are dropped, so the list never grows
        await this.noteModel.updateOne({ user: user._id }, { $pull: { weeks: { weekStart: { $lt: patternReadFrom(today) } } } });
        return this.view(user);
    }

    /** A big buy: count it as usual spending, or keep it as a one-off */
    async chooseOneOff(user: IUser, costId: string, body: OneOffChoiceDto) {
        if (!Types.ObjectId.isValid(costId)) throw new NotFoundException('Cost not found');
        const me = new Types.ObjectId(String(user._id));
        const cost = await this.costModel.findOne({ _id: costId, sharedBy: me }).select({ _id: 1 }).lean();
        if (!cost) throw new NotFoundException('Cost not found');
        const id = new Types.ObjectId(costId);
        await this.noteModel.updateOne({ user: user._id }, { $pull: { oneOffs: { cost: id } } }, { upsert: true });
        await this.noteModel.updateOne({ user: user._id }, { $push: { oneOffs: { cost: id, counted: body.counted } } });
        return this.view(user);
    }

    /* ---------- Add Cost name hints ---------- */

    /** Names the person has typed before, most used first, each with the category they usually give it.
     *  Bill payments are left out (made by a bill, or named like one): bills aren't logged as costs. */
    async costNames(user: IUser) {
        const me = new Types.ObjectId(String(user._id));
        const [rows, bills] = await Promise.all([
            this.costModel
                .find({ addedBy: me, date: { $gte: dayKeyToDate(addDays(todayKey(), -NAME_DAYS)) } })
                .select({ name: 1, category: 1, date: 1, billing: 1 })
                .sort({ date: -1 })
                .limit(2000)
                .lean<{ name: string; category: string; date: Date; billing?: unknown }[]>(),
            this.billingModel.find({ sharedBy: me }).select({ name: 1 }).lean<{ name: string }[]>(),
        ]);
        const isFromBill = billCostTest(bills);
        const byName = new Map<string, { count: number; last: number; spellings: Map<string, number>; categories: Map<string, number> }>();
        for (const r of rows) {
            if (isFromBill(r)) continue;
            const key = normalizeName(r.name);
            if (!key) continue;
            if (!byName.has(key)) byName.set(key, { count: 0, last: new Date(r.date).getTime(), spellings: new Map(), categories: new Map() });
            const e = byName.get(key)!;
            e.count++;
            const spelling = String(r.name).trim();
            e.spellings.set(spelling, (e.spellings.get(spelling) ?? 0) + 1);
            e.categories.set(r.category, (e.categories.get(r.category) ?? 0) + 1);
        }
        const most = (m: Map<string, number>) => [...m.entries()].sort((a, b) => b[1] - a[1])[0][0];
        return [...byName.values()]
            .sort((a, b) => b.count - a.count || b.last - a.last)
            .slice(0, MAX_NAMES)
            .map((e) => ({ name: most(e.spellings), category: most(e.categories), count: e.count }));
    }
}
