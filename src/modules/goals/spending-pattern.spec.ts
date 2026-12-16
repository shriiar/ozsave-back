import { describe, expect, it } from '@jest/globals';
import { spendingPattern, SpendRow } from './spending-pattern';
import { addDays } from '../income/pay-schedule';

const today = '2026-12-16';
/** One cost on the day `n` weeks back (week 0 = the 7 days before today) */
const inWeek = (n: number, cents: number, category = 'groceries'): SpendRow => ({ day: addDays(today, -(7 * n + 3)), cents, category });

describe('spending pattern', () => {
    it('is the typical week, so one big buy does not change it', () => {
        // 12 weeks of $100, one of them with a $1,500 laptop on top
        const rows = Array.from({ length: 12 }, (_, n) => inWeek(n, 10000));
        rows.push(inWeek(4, 150000, 'shopping'));
        const p = spendingPattern(rows, today, addDays(today, -200));
        expect(p.weeksUsed).toBe(12);
        expect(p.weeklyCents).toBe(10000);
        expect(p.fortnightlyCents).toBe(20000);
        expect(p.monthlyCents).toBe(43333); // $100 × 52 ÷ 12
        expect(p.confidence).toBe('normal');
    });

    it('takes the middle of an even number of weeks', () => {
        // 4 full weeks of history: $50, $100, $200, $400 → between $100 and $200
        const rows = [inWeek(0, 5000), inWeek(1, 10000), inWeek(2, 20000), inWeek(3, 40000)];
        const p = spendingPattern(rows, today, addDays(today, -28));
        expect(p.weeksUsed).toBe(4);
        expect(p.weeklyCents).toBe(15000);
    });

    it('skips weeks with nothing logged (an empty week means they did not log, not that they spent nothing)', () => {
        // Logged $300 one week and $100 another, nothing in the other two
        const p = spendingPattern([inWeek(0, 30000), inWeek(2, 10000)], today, addDays(today, -28));
        expect(p.weeksUsed).toBe(2);
        expect(p.weeklyCents).toBe(20000);
        expect(p.confidence).toBe('normal');
    });

    it('only one week logged out of many: that week, marked as a rough estimate', () => {
        const p = spendingPattern([inWeek(1, 30000)], today, addDays(today, -84));
        expect(p.weeklyCents).toBe(30000);
        expect(p.confidence).toBe('low');
    });

    it('splits the typical week by category, so the parts add up to it', () => {
        // Each week: $60 groceries, $40 eating out
        const rows = Array.from({ length: 4 }, (_, n) => [inWeek(n, 6000), inWeek(n, 4000, 'eating_out')]).flat();
        const p = spendingPattern(rows, today, addDays(today, -28));
        expect(p.weeklyCents).toBe(10000);
        expect(Math.round(p.byCategoryPerDayCents.groceries * 7)).toBe(6000);
        expect(Math.round(p.byCategoryPerDayCents.eating_out * 7)).toBe(4000);
    });

    it('under 2 weeks of history: a daily average, marked as a rough estimate', () => {
        // 10 days of history, $200 spent
        const rows = [{ day: addDays(today, -2), cents: 20000, category: 'groceries' }];
        const p = spendingPattern(rows, today, addDays(today, -10));
        expect(p.weeksUsed).toBe(0);
        expect(p.weeklyCents).toBe(14000); // $200 ÷ 10 days × 7
        expect(p.confidence).toBe('low');
    });

    it('a first big shop on day one does not look like a habit', () => {
        const rows = [{ day: addDays(today, -1), cents: 20000, category: 'groceries' }];
        const p = spendingPattern(rows, today, addDays(today, -2));
        expect(p.weeklyCents).toBe(20000); // divided by 7 days, not 2
    });

    it("leaves out today's spending (the day isn't over) and anything before the history", () => {
        const rows = [
            { day: today, cents: 99900, category: 'shopping' },
            { day: addDays(today, -400), cents: 99900, category: 'shopping' },
            inWeek(0, 10000),
            inWeek(1, 10000),
        ];
        const p = spendingPattern(rows, today, addDays(today, -14));
        expect(p.weeklyCents).toBe(10000);
    });
});
