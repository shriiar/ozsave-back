import { describe, expect, it } from '@jest/globals';
import { estimateSinceCheckpoints, expectedIncome, forecastGoals, ForecastInput, freeMoneyBy } from './goal-forecast';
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
        // Tuition comes first, but by 25 Dec only $1,530 is free ($1,800 pay − 9 days at $30), and it stops there.
        // So the MacBook waits for $1,530, not $2,000: $3,530 free by 15 Jan
        expect(out[0].state).toBe('short');
        expect(out[0].projectedCents).toBe(200000 + 153000);
        expect(mac.state).toBe('on_track');
        expect(mac.reachDate).toBe('2027-01-15');
    });

    it("a goal due sooner that falls short only holds back what it gets by its date (then it stops)", () => {
        const big = { id: 'big', targetCents: 1000000, deadline: '2027-01-10', savedCents: 0 };
        const [b, mac] = forecastGoals(input, [macbook, big]);
        const byItsDate = freeMoneyBy(input, '2027-01-10');
        expect(b.state).toBe('short');
        expect(b.projectedCents).toBe(byItsDate);
        // The MacBook waits for that much, not the full $10,000 the big goal will never collect
        expect(mac.state).toBe('on_track');
        expect(mac.projectedCents).toBe(200000);
        expect(mac.reachDate! <= '2027-03-01').toBe(true);
        // and its weekly allowance only sets aside what the big goal actually takes
        const { incomeCents, billCents } = { incomeCents: 1080000, billCents: 240000 };
        expect(mac.weeklyAllowanceCents).toBe(Math.floor(((incomeCents - billCents - byItsDate - 200000) / 75) * 7));
    });

    it('agrees with how the bars share money: on each goal\'s date, the same amount', () => {
        const goals = [
            { id: 'trip', targetCents: 150000, deadline: '2027-01-05', savedCents: 20000 },
            { id: 'big', targetCents: 900000, deadline: '2027-02-01', savedCents: 0 },
            macbook,
        ];
        const yesterday = '2026-12-15';
        const F = (day: string) => (day < today ? 0 : freeMoneyBy(input, day));
        const asBars = (g: (typeof goals)[number]) =>
            estimateSinceCheckpoints(
                goals.map((x) => ({ ...x, confirmedCents: x.savedCents, checkpoint: yesterday })),
                (from, to) => F(to) - F(from),
                g.deadline,
            ).get(g.id)!;
        for (const f of forecastGoals(input, goals)) {
            const g = goals.find((x) => x.id === f.id)!;
            expect(f.projectedCents).toBe(g.savedCents + asBars(g));
        }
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

describe('what each goal has now (since "Update what I have")', () => {
    const TODAY = '2026-12-16';
    // Income on given days; netBetween(from, to) = money after `from`, up to and including `to`
    const money = (days: Record<string, number>) => (from: string, to: string) =>
        Object.entries(days).reduce((sum, [d, c]) => (d > from && d <= to ? sum + c : sum), 0);
    const goals = [
        { id: 'a', targetCents: 100000, deadline: '2027-01-10', savedCents: 0, confirmedCents: 20000, checkpoint: '2026-12-01' },
        { id: 'b', targetCents: 100000, deadline: '2027-02-10', savedCents: 0, confirmedCents: 0, checkpoint: '2026-12-01' },
    ];

    it('each goal gets what keeps it on pace, soonest first, then the spare goes to the soonest', () => {
        // $1,000 left over in the 15 days since 1 Dec
        const est = estimateSinceCheckpoints(goals, () => 100000, TODAY);
        // b needs $1,000 over 71 days: 15 days' worth is $211.27. a gets its pace, then everything spare
        expect(est.get('b')).toBe(21127);
        expect(est.get('a')).toBe(100000 - 21127);
        expect(est.get('a')! + est.get('b')!).toBe(100000); // never more than came in
    });

    it("when money's tight the soonest goal is paid first (the later one waits)", () => {
        // Only $200 left over: a's pace is $300 (15 of 40 days of its $800), so it takes it all
        const est = estimateSinceCheckpoints(goals, () => 20000, TODAY);
        expect(est.get('a')).toBe(20000);
        expect(est.get('b')).toBe(0);
    });

    it('never gives a goal more than it still needs', () => {
        const est = estimateSinceCheckpoints(goals, () => 1_000_000, TODAY);
        expect(est.get('a')).toBe(80000);
        expect(est.get('b')).toBe(100000);
    });

    it('more out than in comes off, from the soonest goal first, never below $0', () => {
        // Spent $50 more than came in: comes off goal a (which had $200)
        const est = estimateSinceCheckpoints(goals, () => -5000, TODAY);
        expect(est.get('a')).toBe(-5000);
        expect(est.get('b')).toBe(0);
        // Spent $500 more: a can only go down to $0; b had nothing to lose
        const worse = estimateSinceCheckpoints(goals, () => -50000, TODAY);
        expect(worse.get('a')).toBe(-20000);
        expect(worse.get('b')).toBe(0);
    });

    it('a goal stops collecting on its date: money after that goes to the goals still going', () => {
        const past = { id: 'p', targetCents: 800000, deadline: '2026-12-01', savedCents: 0, confirmedCents: 30000, checkpoint: '2026-11-20' };
        const live = { id: 'l', targetCents: 300000, deadline: '2027-03-01', savedCents: 0, confirmedCents: 0, checkpoint: '2026-11-20' };
        // $500 came in before 1 Dec, $2,000 after
        const est = estimateSinceCheckpoints([past, live], money({ '2026-11-25': 50000, '2026-12-10': 200000 }), TODAY);
        expect(est.get('p')).toBe(50000); // only what came before its date
        expect(est.get('l')).toBe(200000); // the rest isn't swallowed by the goal whose date passed
    });

    it("a goal never loses money because a goal due sooner took it (only its own stretch running at a loss)", () => {
        // a: told us on 20 Nov, $500 in before its date. b and c: told us on 10 Dec, nothing since.
        const mixed = [
            { id: 'a', targetCents: 80000, deadline: '2026-12-01', savedCents: 0, confirmedCents: 30000, checkpoint: '2026-11-20' },
            { id: 'b', targetCents: 100000, deadline: '2027-01-10', savedCents: 0, confirmedCents: 20000, checkpoint: '2026-12-10' },
            { id: 'c', targetCents: 10000, deadline: '2027-02-01', savedCents: 0, confirmedCents: 15000, checkpoint: '2026-12-10' },
        ];
        const est = estimateSinceCheckpoints(mixed, money({ '2026-11-25': 50000 }), TODAY);
        expect(est.get('a')).toBe(50000);
        expect(est.get('b')).toBe(0); // keeps its $200
        expect(est.get('c')).toBe(0); // keeps its $150
        // b and c's stretch ran $80 at a loss: comes off once (b, the sooner), not from both
        const lossy = estimateSinceCheckpoints(mixed, money({ '2026-11-25': 50000, '2026-12-12': -8000 }), TODAY);
        expect(lossy.get('b')).toBe(-8000);
        expect(lossy.get('c')).toBe(0);
    });

    it('money a goal took only counts against another goal for what came in on days they share', () => {
        // a since 30 Nov, b since 10 Dec. $300 came on 5 Dec (only a's) and $300 on 12 Dec (both)
        const a = { id: 'a', targetCents: 100000, deadline: '2027-01-10', savedCents: 0, confirmedCents: 0, checkpoint: '2026-11-30' };
        const b = { id: 'b', targetCents: 100000, deadline: '2027-03-01', savedCents: 0, confirmedCents: 0, checkpoint: '2026-12-10' };
        const est = estimateSinceCheckpoints([a, b], money({ '2026-12-05': 30000, '2026-12-12': 30000 }), TODAY);
        expect(est.get('a')! + est.get('b')!).toBeLessThanOrEqual(60000); // never more than came in
        expect(est.get('b')).toBeGreaterThan(0); // b gets its pace out of the shared $300
        expect(est.get('a')).toBeGreaterThan(est.get('b')!); // a, the sooner, gets the most
    });
});

describe('income not received yet', () => {
    // Today is Wed 16 Dec
    it('counts income ahead on its own day', () => {
        const { events, unconfirmed } = expectedIncome([{ day: '2026-12-18', cents: 90000 }], today);
        expect(events).toEqual([{ day: '2026-12-18', cents: 90000 }]);
        expect(unconfirmed).toEqual([]);
    });

    it('a payday that passed without being confirmed still counts, from today, for 7 days', () => {
        // Paid Fri 11 Dec: 5 days ago
        const { events, unconfirmed } = expectedIncome([{ day: '2026-12-11', cents: 90000 }], today);
        expect(events).toEqual([{ day: today, cents: 90000 }]);
        expect(unconfirmed).toEqual([{ day: '2026-12-11', cents: 90000, counted: true }]);
    });

    it('stops counting it 7 days after the payday (a pay that late probably is not coming)', () => {
        const sixDays = expectedIncome([{ day: '2026-12-10', cents: 90000 }], today);
        expect(sixDays.events).toHaveLength(1);
        const sevenDays = expectedIncome([{ day: '2026-12-09', cents: 90000 }], today);
        expect(sevenDays.events).toHaveLength(0);
        expect(sevenDays.unconfirmed[0].counted).toBe(false);
    });

    it('not counted if it is from before they last said what they have (it would be in that amount)', () => {
        // Paid Fri 11 Dec, still unconfirmed; they said "I have $1,000" on Mon 14 Dec
        const { events, unconfirmed } = expectedIncome([{ day: '2026-12-11', cents: 90000 }], today, '2026-12-14');
        expect(events).toHaveLength(0);
        expect(unconfirmed[0].counted).toBe(false);
        // Paid after they said it: counted
        expect(expectedIncome([{ day: '2026-12-15', cents: 90000 }], today, '2026-12-14').events).toHaveLength(1);
    });

    it('confirming it at the same amount leaves the forecast where it was', () => {
        // Before: $900 unconfirmed, counted today. After: confirmed, so it's in what you have instead.
        const goal = { id: 'g', targetCents: 400000, deadline: '2027-03-01', savedCents: 100000 };
        const base = { ...input, incomeEvents: [] as { day: string; cents: number }[] };
        const before = forecastGoals({ ...base, incomeEvents: expectedIncome([{ day: '2026-12-11', cents: 90000 }], today).events }, [goal]);
        const after = forecastGoals(base, [{ ...goal, savedCents: 190000 }]);
        expect(after[0].gapCents).toBe(before[0].gapCents);
    });
});
