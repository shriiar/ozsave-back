// Spending pattern: what someone usually spends outside their bills, kept free of the database so it
// can be tested on its own. Used by goals now, and meant for anything else that needs "usual spending".
//
// It's the TYPICAL week, not the average: the last (up to) 12 full weeks are added up week by week
// and the middle one is taken, so one big buy (a laptop, a trip) doesn't make every week look like that.
// Fewer than 2 full weeks of history: a plain daily average instead, marked as a rough estimate.
//
// Only the person's share of costs counts, and costs made by bills are left out before they get here
// (bills are counted on their own, on the days they're due).
import { addDays } from '../income/pay-schedule';

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / MS_DAY);

/** How many full weeks back the typical week looks */
export const PATTERN_WEEKS = 12;
/** Under this many days of history, the pattern is only a rough estimate */
export const MIN_PATTERN_DAYS = 14;
/** A daily average never divides by less than this, so a first big shop doesn't look like a habit */
const MIN_DIVISOR_DAYS = 7;

export type SpendRow = {
    /** 'YYYY-MM-DD' */
    day: string;
    /** The person's share */
    cents: number;
    category: string;
};

export type SpendingPattern = {
    weeklyCents: number;
    fortnightlyCents: number;
    /** A week × 52 ÷ 12 */
    monthlyCents: number;
    perDayCents: number;
    /** Per category, adding up to the typical week (shares of it, from the weeks looked at) */
    byCategoryPerDayCents: Record<string, number>;
    /** Full weeks the typical week was picked from (0 when it's a daily average) */
    weeksUsed: number;
    confidence: 'low' | 'normal';
};

function median(values: number[]): number {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * @param rows      spending (bills left out), any days; only days from `historyFrom` up to yesterday count
 * @param today     'YYYY-MM-DD'; today's spending isn't counted (the day isn't over)
 * @param historyFrom the first day there's history for (joining, or the oldest thing entered)
 */
export function spendingPattern(rows: SpendRow[], today: string, historyFrom: string): SpendingPattern {
    const historyDays = Math.max(0, daysBetween(historyFrom, today));
    const weeksUsed = Math.min(PATTERN_WEEKS, Math.floor(historyDays / 7));
    const confidence = historyDays < MIN_PATTERN_DAYS ? 'low' : 'normal';

    let weeklyCents: number;
    const byCategory: Record<string, number> = {};

    if (weeksUsed >= 2) {
        // Week 0 is the 7 days before today, week 1 the 7 before that, and so on
        const from = addDays(today, -7 * weeksUsed);
        const weeks = new Array<number>(weeksUsed).fill(0);
        for (const r of rows) {
            if (r.day < from || r.day >= today) continue;
            const w = Math.floor((daysBetween(r.day, today) - 1) / 7);
            weeks[w] += r.cents;
            byCategory[r.category] = (byCategory[r.category] ?? 0) + r.cents;
        }
        weeklyCents = median(weeks);
    } else {
        let total = 0;
        for (const r of rows) {
            if (r.day < historyFrom || r.day >= today) continue;
            total += r.cents;
            byCategory[r.category] = (byCategory[r.category] ?? 0) + r.cents;
        }
        weeklyCents = (total / Math.max(MIN_DIVISOR_DAYS, historyDays)) * 7;
    }

    // Categories as shares of the typical week, so "ways to close the gap" add up with it
    const categoryTotal = Object.values(byCategory).reduce((a, b) => a + b, 0);
    const byCategoryPerDayCents: Record<string, number> = {};
    for (const [k, v] of Object.entries(byCategory)) {
        byCategoryPerDayCents[k] = categoryTotal > 0 ? ((v / categoryTotal) * weeklyCents) / 7 : 0;
    }

    return {
        weeklyCents: Math.round(weeklyCents),
        fortnightlyCents: Math.round(weeklyCents * 2),
        monthlyCents: Math.round((weeklyCents * 52) / 12),
        perDayCents: weeklyCents / 7,
        byCategoryPerDayCents,
        weeksUsed: weeksUsed >= 2 ? weeksUsed : 0,
        confidence,
    };
}
