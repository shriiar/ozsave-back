// The savings-goal maths, kept free of the database so it can be tested on its own.
//
// Money still to come is worked out day by day from today to each goal's deadline:
//   + paydays (from the person's pays) and income they've entered for later
//   + their usual one-off income (average of the last few months, pays not counted)
//   - their share of bills due on those days
//   - their usual everyday spending (average of the last few months, bills not counted)
// Goals fill up in deadline order: money goes to the soonest goal until it's covered, then the next.
// Nothing here ever suggests earning more: when a goal is short we only say by how much, and which
// flexible spending could cover it.
import { addDays } from '../income/pay-schedule';

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
export const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / MS_DAY);

/** Spending people can choose to cut back on (rent, groceries, bills and the like aren't) */
export const FLEXIBLE_CATEGORIES = ['eating_out', 'shopping', 'entertainment', 'travel', 'personal_care', 'subscriptions'];

/** Under this many days of history, the averages are only a rough guess */
export const MIN_HISTORY_DAYS = 14;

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
    /** Usual income that isn't from a pay, per day */
    otherIncomePerDayCents: number;
    /** Paydays and income entered for later, from today on */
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
    // Usual one-off income and everyday spending count from tomorrow (today's is partly done)
    const days = Math.max(0, daysBetween(input.today, day));
    incomeCents += Math.round(input.otherIncomePerDayCents * days);
    return { incomeCents, billCents };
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
    let neededBefore = 0; // what the goals due earlier still need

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

        // Everyday spending a week that still lands it: what's left after bills and earlier goals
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
        neededBefore = needed;
    }
    return out;
}

/**
 * The estimate of what's been set aside since each goal was last updated by the person: money that
 * came in minus what was spent since then, shared out in deadline order (a goal never gets more than
 * it still needs). `netSince(day)` is income minus spending after `day`, up to today.
 */
export function estimateSinceCheckpoints(
    goals: (GoalInput & { confirmedCents: number; checkpoint: string })[],
    netSince: (day: string) => number,
): Map<string, number> {
    const out = new Map<string, number>();
    let taken = 0;
    for (const g of sortGoals(goals)) {
        const room = Math.max(0, g.targetCents - g.confirmedCents);
        const est = Math.max(0, Math.min(room, netSince(g.checkpoint) - taken));
        out.set(g.id, est);
        taken += est;
    }
    return out;
}
