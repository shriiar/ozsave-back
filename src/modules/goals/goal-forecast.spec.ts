import { describe, expect, it } from '@jest/globals';
import { estimateSinceCheckpoints, forecastGoals, ForecastInput, freeMoneyBy } from './goal-forecast';
import { paydaysBetween } from '../income/pay-schedule';

// A student: paid $1,800 a fortnight from 18 Dec, $800 rent on the 1st, spends $30 a day ($10 of it eating out)
const today = '2026-12-16';
const pays = paydaysBetween({ frequency: 'fortnightly', anchor: '2026-12-18' }, today, '2028-12-31');
const rentDays = ['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01'];
const input: ForecastInput = {
    today,
    historyDays: 90,
    spendPerDayCents: 3000,
    spendByCategoryPerDayCents: { eating_out: 1000, groceries: 1500, shopping: 500 },
    otherIncomePerDayCents: 0,
    incomeEvents: pays.map((day) => ({ day, cents: 180000 })),
    billEvents: rentDays.map((day) => ({ day, cents: 80000 })),
};
const macbook = { id: 'mac', targetCents: 200000, deadline: '2027-03-01', savedCents: 0 };

describe('goal forecast', () => {
    it('adds up pay, bills and spending to a day', () => {
        // pay 18 Dec, 1 Jan; rent 1 Jan; 16 days of $30
        expect(freeMoneyBy(input, '2027-01-01')).toBe(360000 - 80000 - 48000);
    });

    it('is on track when the money is there with room to spare, and says when', () => {
        const [f] = forecastGoals(input, [macbook]);
        expect(f.state).toBe('on_track');
        expect(f.reachDate).toBe('2027-01-01');
        expect(f.projectedCents).toBe(200000);
        expect(f.gapCents).toBe(0);
    });

    it('is tight when it only just makes it', () => {
        // by 25 Dec: $1,800 pay minus 9 days of $30 = $1,530 free; needs $1,520
        const [f] = forecastGoals(input, [{ id: 't', targetCents: 400000, deadline: '2026-12-25', savedCents: 248000 }]);
        expect(f.state).toBe('tight');
    });

    it('is short with the gap, ways to close it from flexible spending, and what is still to find', () => {
        const [f] = forecastGoals(input, [{ id: 't', targetCents: 400000, deadline: '2026-12-25', savedCents: 200000 }]);
        expect(f.state).toBe('short');
        expect(f.gapCents).toBe(200000 - 153000);
        // halving eating out over 9 days: $45 (shopping would save $22.50, and groceries are never suggested)
        expect(f.ways.map((w) => w.category)).toEqual(['eating_out', 'shopping']);
        expect(f.ways[0].savesCents).toBe(4500);
        expect(f.stillToFindCents).toBe(47000 - 4500 - 2250);
        expect(f.projectedCents).toBe(200000 + 153000);
    });

    it('fills goals in deadline order: the soonest takes the money first', () => {
        const tuition = { id: 't', targetCents: 400000, deadline: '2026-12-25', savedCents: 200000 };
        const out = forecastGoals(input, [macbook, tuition]);
        expect(out.map((f) => f.id)).toEqual(['t', 'mac']);
        const mac = out[1];
        // by 1 Mar: $6,150 free, minus tuition's $2,000 first, leaves $4,150 for a $2,000 MacBook
        expect(mac.state).toBe('on_track');
        expect(mac.reachDate).toBe('2027-01-29');
    });

    it('a smaller weekly allowance when an earlier goal needs money too', () => {
        const alone = forecastGoals(input, [macbook])[0];
        const both = forecastGoals(input, [macbook, { id: 't', targetCents: 100000, deadline: '2027-01-10', savedCents: 0 }])[1];
        expect(both.weeklyAllowanceCents).toBeLessThan(alone.weeklyAllowanceCents);
        // alone: ($10,800 pay − $2,400 rent − $2,000 goal) over 75 days, a week of it
        expect(alone.weeklyAllowanceCents).toBe(Math.floor(((1080000 - 240000 - 200000) / 75) * 7));
    });

    it('reached and past goals', () => {
        const out = forecastGoals(input, [
            { id: 'done', targetCents: 50000, deadline: '2027-01-01', savedCents: 60000 },
            { id: 'old', targetCents: 50000, deadline: '2026-12-01', savedCents: 10000 },
        ]);
        expect(out.find((f) => f.id === 'done')!.state).toBe('reached');
        expect(out.find((f) => f.id === 'old')!.state).toBe('past');
    });

    it('never reaches it when spending is more than income', () => {
        const broke = { ...input, spendPerDayCents: 20000 };
        const [f] = forecastGoals(broke, [macbook]);
        expect(f.state).toBe('short');
        expect(f.reachDate).toBeNull();
        expect(f.weeklyAllowanceCents).toBeGreaterThan(0);
    });
});

describe('estimate since the person last told us', () => {
    const goals = [
        { id: 'a', targetCents: 100000, deadline: '2027-01-10', savedCents: 0, confirmedCents: 20000, checkpoint: '2026-12-01' },
        { id: 'b', targetCents: 100000, deadline: '2027-02-10', savedCents: 0, confirmedCents: 0, checkpoint: '2026-12-01' },
    ];

    it('shares leftover money out in deadline order, never past what a goal needs', () => {
        const est = estimateSinceCheckpoints(goals, () => 100000);
        expect(est.get('a')).toBe(80000); // room left: $1,000 − $200
        expect(est.get('b')).toBe(20000);
    });

    it('nothing when more went out than came in', () => {
        const est = estimateSinceCheckpoints(goals, () => -5000);
        expect(est.get('a')).toBe(0);
        expect(est.get('b')).toBe(0);
    });
});
