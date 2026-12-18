// The savings-goal maths, kept free of the database so it can be tested on its own.
//
// Money still to come is worked out day by day from today to each goal's deadline:
//   + paydays (from the person's pays) and income they've entered for later
//   + paydays that have passed but aren't confirmed yet, for 7 days (they most likely came)
//   - their share of bills due on those days
//   - their usual everyday spending: the top of their usual week, plus now-and-then spending spread out
//     (see ../spending-pattern/spending-pattern.ts)
// One-off income (gifts, selling something) is never guessed from the past: only what's entered counts.
// The forecast leans cautious on purpose: better a pleasant surprise than finding out too late.
// Goals fill up in deadline order: money goes to the soonest goal until it's covered, then the next.
// A goal stops collecting on its date, so a goal due sooner only holds back what it will actually get by
// then: if it falls short, money after its date goes to the next goal. This is the same rule the bars
// follow (see estimateSinceCheckpoints): looked at on each goal's date, the two give the same amounts.
// Nothing here ever suggests earning more: when a goal is short we only say by how much, and things the
// person could actually do: skip one of a habit a week, or one fewer of something occasional before the
// date. Never a bill, never "spend half".

// "Ready by" is a date the money stays there from (not a payday it's there for a moment before rent takes
// it back), and "Move the date to …" is only offered for a date that works without making another goal short.
import { addDays } from '../income/pay-schedule';

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / MS_DAY);

/** Habits someone can skip one of a week (rent, groceries and the like aren't). Only costs people add
 *  themselves get here: costs a bill made are left out before, whatever the bill's category. Subscriptions
 *  aren't habits: a monthly one logged as a cost gets "Add it as a bill?" instead. */
export const HABIT_CATEGORIES = ['eating_out', 'shopping', 'entertainment', 'personal_care'];
/** A habit is something bought at least this many times a usual week */
export const HABIT_MIN_TIMES = 2;
/** Occasional spending someone can have one fewer of before a date */
export const OCCASIONAL_CATEGORIES = ['travel', 'entertainment', 'shopping'];
/** A suggestion must add at least this much to the goal … */
export const SUGGESTION_MIN_CENTS = 2_000;
/** … and at least this share of what's missing */
export const SUGGESTION_MIN_SHARE = 0.1;
export const MAX_SUGGESTIONS = 3;

/** Under this many days of history, the averages are only a rough guess */
export const MIN_HISTORY_DAYS = 14;

/** A payday that's passed without being confirmed still counts as coming for this many days */
export const UNCONFIRMED_GRACE_DAYS = 7;

export type DayAmount = { day: string; cents: number };

/** A category of the person's spending, as the spending pattern sees it */
export type SpendHabit = {
    category: string;
    kind: 'weekly' | 'now_and_then';
    /** How many a usual week (weekly) */
    timesPerWeek: number;
    /** A single cost (weekly), or one time it happens (now_and_then) */
    typicalCents: number;
    /** About every how many weeks (now_and_then) */
    everyWeeks: number | null;
    /** The name, when one clearly stands out */
    topName: string | null;
};

/** Something the person could do for a short goal */
export type Suggestion = {
    /** skip_weekly: "Skip 1 eating out a week (~$15 each)" · one_fewer: "One fewer trip before 3 Mar (~$120)" */
    kind: 'skip_weekly' | 'one_fewer';
    category: string;
    /** Use the name instead of the category when there is one */
    name: string | null;
    /** One of them */
    eachCents: number;
    /** What it adds to the goal by its date */
    savesCents: number;
};

export type ForecastInput = {
    /** 'YYYY-MM-DD' in Australia */
    today: string;
    /** Days of history the averages come from */
    historyDays: number;
    /** Usual everyday spending (your share, bills left out), per day */
    spendPerDayCents: number;
    /** Their spending by category, from the spending pattern: what suggestions are made from */
    habits: SpendHabit[];
    /** Paydays and income entered for later, from today on (see expectedIncome) */
    incomeEvents: DayAmount[];
    /** Your share of bills due, from today on */
    billEvents: DayAmount[];
};

export type GoalInput = {
    id: string;
    targetCents: number;
    /** 'YYYY-MM-DD' */
    deadline: string;
    /** Set aside so far: what the person told us, plus the estimate since then */
    savedCents: number;
    createdAt?: Date | string;
};

export type GoalState = 'reached' | 'on_track' | 'tight' | 'short' | 'past';

export type GoalForecast = {
    id: string;
    state: GoalState;
    /** What it should come to by the deadline (never more than the target) */
    projectedCents: number;
    /** Short by this much at the deadline (0 unless short) */
    gapCents: number;
    /** The day it's expected to be covered, or null if not within a year after the deadline */
    reachDate: string | null;
    /** Days from today to the deadline */
    daysLeft: number;
    /** Everyday spending a week that still gets this goal (and the ones due before it) there */
    weeklyAllowanceCents: number;
    /** Things they could do, biggest first (short goals only; each adds at least $20 or a tenth of the gap) */
    suggestions: Suggestion[];
    /** Left after the suggestions above */
    stillToFindCents: number;
    /** Short goals: a date to move it to that gets it there without making another goal short (null if none) */
    moveTo: string | null;
    /** Put this much aside from each pay (paydays from today to its date) to get there; null if no pay before then */
    perPayCents: number | null;
    /** How many paydays that's spread over */
    paysLeft: number;
};

/** Money in minus money out, from today up to and including `day`, without everyday spending */
function scheduledNet(input: ForecastInput, day: string): { incomeCents: number; billCents: number } {
    let incomeCents = 0;
    let billCents = 0;
    for (const e of input.incomeEvents) if (e.day >= input.today && e.day <= day) incomeCents += e.cents;
    for (const e of input.billEvents) if (e.day >= input.today && e.day <= day) billCents += e.cents;
    return { incomeCents, billCents };
}

/**
 * Income not received yet, as the forecast counts it. Ahead: counted on its day. Passed but not
 * confirmed: counted today for UNCONFIRMED_GRACE_DAYS days after its date, then not at all (a pay that
 * late probably isn't coming). Never counted in what someone has now: only confirmed income is.
 * `toldOn`: the last day they told us what they have ("Update what I have"). A passed payday on or
 * before then isn't counted: if it came, it's already in what they said they have.
 */
export function expectedIncome<T extends DayAmount>(
    pending: T[],
    today: string,
    toldOn?: string | null,
): { events: DayAmount[]; unconfirmed: (T & { counted: boolean })[] } {
    const events: DayAmount[] = [];
    const unconfirmed: (T & { counted: boolean })[] = [];
    for (const p of pending) {
        if (p.day >= today) {
            events.push({ day: p.day, cents: p.cents });
            continue;
        }
        const counted = daysBetween(p.day, today) < UNCONFIRMED_GRACE_DAYS && !(toldOn && p.day <= toldOn);
        if (counted) events.push({ day: today, cents: p.cents });
        unconfirmed.push({ ...p, counted });
    }
    return { events, unconfirmed };
}

/** Free money from today up to and including `day` */
export function freeMoneyBy(input: ForecastInput, day: string): number {
    const { incomeCents, billCents } = scheduledNet(input, day);
    const days = Math.max(0, daysBetween(input.today, day));
    return incomeCents - billCents - Math.round(input.spendPerDayCents * days);
}

export function sortGoals<T extends GoalInput>(goals: T[]): T[] {
    return [...goals].sort(
        (a, b) =>
            a.deadline.localeCompare(b.deadline) ||
            new Date(a.createdAt ?? 0).getTime() - new Date(b.createdAt ?? 0).getTime() ||
            a.id.localeCompare(b.id),
    );
}

/** After its date, a suggested date must keep the money there this many days (past the payday peak) */
const SAFE_DAYS_AFTER = 7;

type Eval = { remaining: number; needed: number; forThis: number; surplus: number; state: GoalState };

/** Free money on each day from today: free[i] is freeMoneyBy(today + i) */
function freeByDay(input: ForecastInput, days: number): number[] {
    const inc = new Array<number>(days).fill(0);
    for (const e of input.incomeEvents) {
        const i = daysBetween(input.today, e.day);
        if (i >= 0 && i < days) inc[i] += e.cents;
    }
    for (const e of input.billEvents) {
        const i = daysBetween(input.today, e.day);
        if (i >= 0 && i < days) inc[i] -= e.cents;
    }
    const free = new Array<number>(days);
    let sum = 0;
    for (let i = 0; i < days; i++) {
        sum += inc[i];
        free[i] = sum - Math.round(input.spendPerDayCents * i);
    }
    return free;
}

/**
 * Things someone could do for a goal that's short by `gap`, with `daysLeft` to its date:
 *  - a habit (bought 2+ times a usual week): skip one a week, priced from their own typical cost
 *  - something occasional that's due before the date: one fewer
 * Only ones that add at least $20 and a tenth of the gap, biggest first, at most 3.
 */
export function suggestionsFor(habits: SpendHabit[], daysLeft: number, gap: number): Suggestion[] {
    const weeks = Math.floor(Math.max(0, daysLeft) / 7);
    const min = Math.max(SUGGESTION_MIN_CENTS, Math.round(gap * SUGGESTION_MIN_SHARE));
    const out: Suggestion[] = [];
    for (const h of habits) {
        if (h.typicalCents <= 0) continue;
        if (h.kind === 'weekly' && HABIT_CATEGORIES.includes(h.category) && h.timesPerWeek >= HABIT_MIN_TIMES && weeks >= 1) {
            out.push({ kind: 'skip_weekly', category: h.category, name: h.topName, eachCents: h.typicalCents, savesCents: h.typicalCents * weeks });
        } else if (h.kind === 'now_and_then' && OCCASIONAL_CATEGORIES.includes(h.category) && h.everyWeeks && daysLeft / 7 >= h.everyWeeks) {
            out.push({ kind: 'one_fewer', category: h.category, name: h.topName, eachCents: h.typicalCents, savesCents: h.typicalCents });
        }
    }
    return out
        .filter((w) => w.savesCents >= min)
        .sort((a, b) => b.savesCents - a.savesCents || (a.category < b.category ? -1 : 1))
        .slice(0, MAX_SUGGESTIONS);
}

export function forecastGoals(input: ForecastInput, goals: GoalInput[]): GoalForecast[] {
    const sorted = sortGoals(goals);
    if (!sorted.length) return [];
    const lastDeadline = sorted.reduce((m, g) => (g.deadline > m ? g.deadline : m), input.today);
    const days = Math.max(0, daysBetween(input.today, lastDeadline)) + 365 + SAFE_DAYS_AFTER + 1;
    const free = freeByDay(input, days);
    const freeAt = (i: number) => (i < 0 ? 0 : free[Math.min(i, days - 1)]);
    const minFree = (from: number, to: number) => {
        let m = Infinity;
        for (let i = Math.max(0, from); i <= Math.min(to, days - 1); i++) if (free[i] < m) m = free[i];
        return m;
    };
    const cushionFor = (remaining: number) => Math.max(Math.round(remaining * 0.1), Math.round(input.spendPerDayCents * 7));

    // Each goal in deadline order: does the money get there, given what the goals before it take by their dates?
    const evaluate = (list: GoalInput[]): Map<string, Eval> => {
        const out = new Map<string, Eval>();
        let neededBefore = 0;
        for (const g of sortGoals(list)) {
            const remaining = Math.max(0, g.targetCents - g.savedCents);
            const d = daysBetween(input.today, g.deadline);
            if (remaining === 0 || d < 0) {
                out.set(g.id, { remaining, needed: neededBefore, forThis: 0, surplus: 0, state: remaining === 0 ? 'reached' : 'past' });
                continue;
            }
            const needed = neededBefore + remaining;
            const f = freeAt(d);
            const surplus = f - needed;
            const forThis = Math.min(remaining, Math.max(0, f - neededBefore));
            const state: GoalState = surplus < 0 ? 'short' : surplus < cushionFor(remaining) ? 'tight' : 'on_track';
            out.set(g.id, { remaining, needed, forThis, surplus, state });
            // It stops collecting on its date: later goals only wait for what it actually gets
            neededBefore += forThis;
        }
        return out;
    };
    const now = evaluate(sorted);
    const horizon = daysBetween(input.today, lastDeadline) + 365;

    // Paydays (any income) from today up to each date
    const incomeDays = [...new Set(input.incomeEvents.filter((e) => e.day >= input.today).map((e) => e.day))].sort();

    const out: GoalForecast[] = [];
    for (const g of sorted) {
        const e = now.get(g.id)!;
        const daysLeft = daysBetween(input.today, g.deadline);
        const base: GoalForecast = {
            id: g.id,
            state: e.state,
            projectedCents: Math.min(g.targetCents, g.savedCents),
            gapCents: 0,
            reachDate: null,
            daysLeft,
            weeklyAllowanceCents: 0,
            suggestions: [],
            stillToFindCents: 0,
            moveTo: null,
            perPayCents: null,
            paysLeft: 0,
        };
        if (e.state === 'reached') {
            out.push({ ...base, projectedCents: g.targetCents, reachDate: input.today });
            continue;
        }
        if (e.state === 'past') {
            out.push({ ...base, gapCents: e.remaining });
            continue;
        }

        // Ready by: the first day the money's there and stays there up to its date (after its date: for a week)
        let reachDate: string | null = null;
        for (let d = 0; d <= daysLeft + 365 && d <= horizon; d++) {
            const until = d <= daysLeft ? daysLeft : d + SAFE_DAYS_AFTER;
            if (freeAt(d) >= e.needed && minFree(d, until) >= e.needed) {
                reachDate = addDays(input.today, d);
                break;
            }
        }

        // Everyday spending a week that still lands it: what's left after bills and what earlier goals take
        const { incomeCents, billCents } = scheduledNet(input, g.deadline);
        const spendDays = Math.max(1, daysLeft);
        const allowance = Math.max(0, Math.floor(((incomeCents - billCents - e.needed) / spendDays) * 7));

        // Put aside from each pay: what's left to find, over the paydays before its date
        const paysLeft = incomeDays.filter((d) => d <= g.deadline).length;
        const perPayCents = paysLeft ? Math.ceil(e.remaining / paysLeft) : null;

        let suggestions: Suggestion[] = [];
        let stillToFind = 0;
        let gap = 0;
        let moveTo: string | null = null;
        if (e.state === 'short') {
            // What this goal lacks on its date (never more than the goal itself)
            gap = e.remaining - e.forThis;
            suggestions = suggestionsFor(input.habits, daysLeft, gap);
            stillToFind = Math.max(0, gap - suggestions.reduce((a, w) => a + w.savesCents, 0));

            // A date to move it to: it gets there, the money stays a week, and no other goal ends up short
            if (reachDate) {
                for (let d = daysBetween(input.today, reachDate); d <= horizon; d++) {
                    const day = addDays(input.today, d);
                    const moved = evaluate(goals.map((x) => (x.id === g.id ? { ...x, deadline: day } : x)));
                    const me = moved.get(g.id)!;
                    if (me.state === 'short' || minFree(d, d + SAFE_DAYS_AFTER) < me.needed) continue;
                    let hurts = false;
                    for (const [id, m] of moved) if (id !== g.id && m.state === 'short' && now.get(id)!.state !== 'short') hurts = true;
                    if (hurts) continue;
                    moveTo = day;
                    break;
                }
            }
        }

        out.push({
            ...base,
            projectedCents: g.savedCents + e.forThis,
            gapCents: gap,
            reachDate,
            weeklyAllowanceCents: allowance,
            suggestions,
            stillToFindCents: stillToFind,
            moveTo,
            perPayCents,
            paysLeft,
        });
    }
    return out;
}

/**
 * Money that's come in since a moment, as goals see it: the most it has ever added up to since then
 * (never below $0). Money already in a goal is never taken back: a week of spending more than came in
 * only means what comes in next makes up for it first, before goals get more.
 * `flows`: money in (+) and out (−) by day; `at` is when it was entered (ms), for the starting day.
 * Counts days after `from` up to `to`, plus what was entered on `from` itself after `fromAt`.
 */
export function gainSince(flows: { day: string; at: number | null; cents: number }[], from: string, to: string, fromAt: number | null): number {
    return flowSince(flows, from, to, fromAt).gain;
}

/** gainSince, and where the money is now (`net`); gain − net is what has to be made up before goals get more */
export function flowSince(flows: { day: string; at: number | null; cents: number }[], from: string, to: string, fromAt: number | null) {
    const byDay = new Map<string, number>();
    for (const f of flows) {
        if (f.day > to || f.day < from) continue;
        if (f.day === from && (fromAt == null || f.at == null || f.at <= fromAt)) continue;
        byDay.set(f.day, (byDay.get(f.day) ?? 0) + f.cents);
    }
    let net = 0;
    let gain = 0;
    for (const day of [...byDay.keys()].sort()) {
        net += byDay.get(day)!;
        if (net > gain) gain = net;
    }
    return { gain, net };
}

/** A stretch of days: after `from` (and what was entered on `from` after `fromAt`), up to and including `to` */
type Stretch = { from: string; fromAt: number | null; to: string };
const stretchDays = (s: Stretch) => Math.max(0, daysBetween(s.from, s.to));
const laterStart = (a: Stretch, b: Stretch): Pick<Stretch, 'from' | 'fromAt'> => {
    if (a.from !== b.from) return a.from > b.from ? a : b;
    return (a.fromAt ?? Infinity) >= (b.fromAt ?? Infinity) ? a : b;
};

/**
 * What each goal has gained since the person last told us what they have for it ("Update what I have",
 * or adding it): the money that came in since then, over its own stretch, up to today, or up to its date
 * once that's passed (a goal stops collecting money on its date).
 *
 * Money already in a goal is never taken back: bills and spending only slow down what gets added next
 * (see gainSince). The bar only goes down if the person changes it.
 *
 * It's shared like this:
 *   1. each goal gets what it needs to stay on pace (what's left to find, spread evenly up to its date),
 *      soonest goal first, so a goal due soon is never put at risk for one due later
 *   2. anything spare goes to the soonest goal, then the next, never past what a goal needs
 * So every goal's bar moves, and the soonest one moves fastest.
 *
 * Goals' stretches can differ (each has its own "Update what I have" moment), so money one goal took only
 * counts against another for the part that came in while their stretches overlap.
 * `gainBetween(from, to, fromAt)`: gainSince over the person's money.
 */
export function estimateSinceCheckpoints(
    goals: (GoalInput & { confirmedCents: number; checkpoint: string; checkpointAt?: Date | string | null })[],
    gainBetween: (from: string, to: string, fromAt: number | null) => number,
    today: string,
): Map<string, number> {
    const rows = sortGoals(goals).map((g) => {
        const fromAt = g.checkpointAt ? new Date(g.checkpointAt).getTime() : null;
        const stretch: Stretch = { from: g.checkpoint, fromAt, to: g.deadline < today ? g.deadline : today };
        const live = stretchDays(stretch) > 0 || (fromAt != null && stretch.to === stretch.from);
        const gain = live ? gainBetween(stretch.from, stretch.to, fromAt) : 0;
        const room = Math.max(0, g.targetCents - g.confirmedCents);
        // On pace: what's left to find, spread evenly from the checkpoint to the date (at least a day's worth)
        const total = daysBetween(g.checkpoint, g.deadline);
        const elapsed = Math.max(1, Math.min(stretchDays(stretch), total));
        const due = total <= 0 ? room : Math.round((room * elapsed) / total);
        return { id: g.id, stretch, gain, room, due, est: 0 };
    });

    type Row = (typeof rows)[number];
    // How much of o's money came while r's stretch was running too, 0 to 1
    const shared = new Map<string, number>();
    const shareOf = (o: Row, r: Row) => {
        const key = `${o.id}|${r.id}`;
        if (!shared.has(key)) {
            const start = laterStart(o.stretch, r.stretch);
            const to = o.stretch.to < r.stretch.to ? o.stretch.to : r.stretch.to;
            const both = o.gain && to >= start.from ? gainBetween(start.from, to, start.fromAt) / o.gain : 0;
            shared.set(key, Math.min(1, Math.max(0, both)));
        }
        return shared.get(key)!;
    };
    // Money other goals already took that came in this goal's stretch
    const takenIn = (r: Row) => rows.reduce((sum, o) => (o !== r && o.est > 0 ? sum + o.est * shareOf(o, r) : sum), 0);

    const gaining = rows.filter((r) => r.gain > 0);
    // 1. On pace, soonest first
    for (const r of gaining) r.est = Math.max(0, Math.min(r.room, r.due, Math.floor(r.gain - takenIn(r))));
    // 2. What's spare, soonest first
    for (const r of gaining) r.est += Math.max(0, Math.min(r.room - r.est, Math.floor(r.gain - r.est - takenIn(r))));

    return new Map(rows.map((r) => [r.id, r.est]));
}
