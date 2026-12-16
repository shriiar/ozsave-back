// The savings-goal maths, kept free of the database so it can be tested on its own.
//
// Money still to come is worked out day by day from today to each goal's deadline:
//   + paydays (from the person's pays) and income they've entered for later
//   + paydays that have passed but aren't confirmed yet, for 7 days (they most likely came)
//   - their share of bills due on those days
//   - their usual everyday spending (the typical week: see spending-pattern.ts)
// One-off income (gifts, selling something) is never guessed from the past: only what's entered counts.
// The forecast leans cautious on purpose: better a pleasant surprise than finding out too late.
// Goals fill up in deadline order: money goes to the soonest goal until it's covered, then the next.
// A goal stops collecting on its date, so a goal due sooner only holds back what it will actually get by
// then: if it falls short, money after its date goes to the next goal. This is the same rule the bars
// follow (see estimateSinceCheckpoints): looked at on each goal's date, the two give the same amounts.
// Nothing here ever suggests earning more: when a goal is short we only say by how much, and which
// flexible spending could cover it.
import { addDays } from '../income/pay-schedule';

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / MS_DAY);

/** Spending people can choose to cut back on (rent, groceries and the like aren't). Only costs people add
 *  themselves get here: costs a bill made are left out before (bills are counted on their due days, and
 *  nobody can pay a bill by half), whatever the bill's category. */
export const FLEXIBLE_CATEGORIES = ['eating_out', 'shopping', 'entertainment', 'travel', 'personal_care', 'subscriptions'];

/** Under this many days of history, the averages are only a rough guess */
export const MIN_HISTORY_DAYS = 14;

/** A payday that's passed without being confirmed still counts as coming for this many days */
export const UNCONFIRMED_GRACE_DAYS = 7;

export type DayAmount = { day: string; cents: number };

export type ForecastInput = {
    /** 'YYYY-MM-DD' in Australia */
    today: string;
    /** Days of history the averages come from */
    historyDays: number;
    /** Usual everyday spending (your share, bills left out), per day */
    spendPerDayCents: number;
    /** The same, per category */
    spendByCategoryPerDayCents: Record<string, number>;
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
    /** Halving these would close the gap, biggest first (short goals only) */
    ways: { category: string; weeklyCents: number; savesCents: number }[];
    /** Left after the ways above */
    stillToFindCents: number;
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

export function forecastGoals(input: ForecastInput, goals: GoalInput[]): GoalForecast[] {
    const out: GoalForecast[] = [];
    let neededBefore = 0; // what the goals due earlier will take by their own dates

    for (const g of sortGoals(goals)) {
        const remaining = Math.max(0, g.targetCents - g.savedCents);
        const daysLeft = daysBetween(input.today, g.deadline);
        const base: GoalForecast = {
            id: g.id,
            state: 'on_track',
            projectedCents: Math.min(g.targetCents, g.savedCents),
            gapCents: 0,
            reachDate: null,
            daysLeft,
            weeklyAllowanceCents: 0,
            ways: [],
            stillToFindCents: 0,
        };

        if (remaining === 0) {
            out.push({ ...base, state: 'reached', projectedCents: g.targetCents, reachDate: input.today });
            continue;
        }
        if (daysLeft < 0) {
            out.push({ ...base, state: 'past', gapCents: remaining });
            continue;
        }

        const needed = neededBefore + remaining;
        const free = freeMoneyBy(input, g.deadline);
        const surplus = free - needed;
        const forThis = Math.min(remaining, Math.max(0, free - neededBefore));

        // The first day the money's there (looking up to a year past the deadline)
        let reachDate: string | null = null;
        for (let d = 0, day = input.today; d <= daysLeft + 365; d++, day = addDays(day, 1)) {
            if (freeMoneyBy(input, day) >= needed) {
                reachDate = day;
                break;
            }
        }

        // Everyday spending a week that still lands it: what's left after bills and what earlier goals take
        const { incomeCents, billCents } = scheduledNet(input, g.deadline);
        const spendDays = Math.max(1, daysLeft);
        const allowance = Math.max(0, Math.floor(((incomeCents - billCents - needed) / spendDays) * 7));

        // A cushion of a week's spending (or a tenth of what's left), so "on track" isn't a coin flip
        const cushion = Math.max(Math.round(remaining * 0.1), Math.round(input.spendPerDayCents * 7));
        const state: GoalState = surplus < 0 ? 'short' : surplus < cushion ? 'tight' : 'on_track';

        let ways: GoalForecast['ways'] = [];
        let stillToFind = 0;
        if (state === 'short') {
            const gap = -surplus;
            let covered = 0;
            const candidates = FLEXIBLE_CATEGORIES.map((category) => {
                const perDay = input.spendByCategoryPerDayCents[category] ?? 0;
                return {
                    category,
                    weeklyCents: Math.round(perDay * 7),
                    savesCents: Math.round((perDay * Math.max(0, daysLeft)) / 2),
                };
            })
                .filter((w) => w.savesCents >= 500) // at least $5, or it isn't worth saying
                .sort((a, b) => b.savesCents - a.savesCents);
            for (const w of candidates) {
                if (covered >= gap || ways.length >= 3) break;
                ways.push(w);
                covered += w.savesCents;
            }
            stillToFind = Math.max(0, gap - covered);
        }

        out.push({
            ...base,
            state,
            projectedCents: g.savedCents + forThis,
            gapCents: Math.max(0, -surplus),
            reachDate,
            weeklyAllowanceCents: allowance,
            ways,
            stillToFindCents: stillToFind,
        });
        // It stops collecting on its date: later goals only wait for what it actually gets
        neededBefore += forThis;
    }
    return out;
}

/** A stretch of days: after `from`, up to and including `to` */
type Stretch = { from: string; to: string };
const stretchDays = (s: Stretch) => Math.max(0, daysBetween(s.from, s.to));

/**
 * What each goal has gained or lost since the person last told us what they have for it ("Update what
 * I have"): money in minus money out over its own stretch, from then up to today, or up to its date
 * once that's passed (a goal stops collecting money on its date).
 *
 * Leftover money is shared like this:
 *   1. each goal gets what it needs to stay on pace (what's left to find, spread evenly up to its date),
 *      soonest goal first, so a goal due soon is never put at risk for one due later
 *   2. anything spare goes to the soonest goal, then the next, never past what a goal needs
 * So every goal's bar moves, and the soonest one moves fastest.
 *
 * More out than in comes off once, soonest goal first, never below $0: after a bad week the bar goes
 * down. A goal never goes down just because a goal due sooner took the money.
 *
 * Goals' stretches can differ (each has its own "Update what I have" day), so money one goal took only
 * counts against another for the part that came in on days their stretches share (by money, not days:
 * a pay on a shared day counts in full).
 * `netBetween(from, to)`: income minus spending after `from`, up to and including `to`.
 */
export function estimateSinceCheckpoints(
    goals: (GoalInput & { confirmedCents: number; checkpoint: string })[],
    netBetween: (from: string, to: string) => number,
    today: string,
): Map<string, number> {
    const rows = sortGoals(goals).map((g) => {
        const stretch: Stretch = { from: g.checkpoint, to: g.deadline < today ? g.deadline : today };
        const net = stretchDays(stretch) ? netBetween(stretch.from, stretch.to) : 0;
        const room = Math.max(0, g.targetCents - g.confirmedCents);
        // On pace: what's left to find, spread evenly from the checkpoint to the date
        const total = daysBetween(g.checkpoint, g.deadline);
        const due = total <= 0 ? room : Math.round((room * Math.min(stretchDays(stretch), total)) / total);
        return { id: g.id, stretch, net, room, due, confirmed: g.confirmedCents, est: 0 };
    });

    type Row = (typeof rows)[number];
    // How much of o's money (or loss) came on days r's stretch covers too, 0 to 1
    const shared = new Map<string, number>();
    const shareOf = (o: Row, r: Row) => {
        const key = `${o.id}|${r.id}`;
        if (!shared.has(key)) {
            const from = o.stretch.from > r.stretch.from ? o.stretch.from : r.stretch.from;
            const to = o.stretch.to < r.stretch.to ? o.stretch.to : r.stretch.to;
            const both = o.net && daysBetween(from, to) > 0 ? netBetween(from, to) / o.net : 0;
            shared.set(key, Math.min(1, Math.max(0, both)));
        }
        return shared.get(key)!;
    };
    // Money other goals already took (or lost) that came in this goal's stretch
    const takenIn = (r: Row, sign: 1 | -1) =>
        rows.reduce((sum, o) => (o !== r && Math.sign(o.est) === sign ? sum + o.est * shareOf(o, r) : sum), 0);

    const gaining = rows.filter((r) => r.net > 0);
    // 1. On pace, soonest first
    for (const r of gaining) r.est = Math.max(0, Math.min(r.room, r.due, Math.floor(r.net - takenIn(r, 1))));
    // 2. What's spare, soonest first
    for (const r of gaining) r.est += Math.max(0, Math.min(r.room - r.est, Math.floor(r.net - r.est - takenIn(r, 1))));
    // More out than in: once, soonest first, never below $0
    for (const r of rows.filter((x) => x.net < 0)) r.est = Math.max(-r.confirmed, Math.min(0, Math.ceil(r.net - takenIn(r, -1))));

    return new Map(rows.map((r) => [r.id, r.est || 0])); // no -0
}
