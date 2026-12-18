import { describe, expect, it } from '@jest/globals';
import { estimateSinceCheckpoints, expectedIncome, forecastGoals, ForecastInput, freeMoneyBy, gainSince, SpendHabit, suggestionsFor } from './goal-forecast';
import { paydaysBetween } from '../income/pay-schedule';

// A student: paid $1,800 a fortnight from 18 Dec, $800 rent on the 1st, spends $30 a day ($10 of it eating out)
const today = '2026-12-16';
const pays = paydaysBetween({ frequency: 'fortnightly', anchor: '2026-12-18' }, today, '2028-12-31');
const rentDays = ['2027-01-01', '2027-02-01', '2027-03-01', '2027-04-01'];
const input: ForecastInput = {
    today,
    historyDays: 90,
    spendPerDayCents: 3000,
    // Uber Eats 4 times a week at ~$17, a weekly shop, a weekend away every 6 weeks
    habits: [
        { category: 'eating_out', kind: 'weekly', timesPerWeek: 4, typicalCents: 1750, everyWeeks: null, topName: 'Uber Eats' },
        { category: 'groceries', kind: 'weekly', timesPerWeek: 1, typicalCents: 10500, everyWeeks: null, topName: null },
        { category: 'travel', kind: 'now_and_then', timesPerWeek: 0, typicalCents: 12000, everyWeeks: 6, topName: null },
    ],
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
        // There's $2,320 free on 1 Jan (payday), but spending takes it under $2,000 before the next pay:
        // ready from 15 Jan, when it stays there
        expect(f.reachDate).toBe('2027-01-15');
        expect(f.projectedCents).toBe(200000);
        expect(f.gapCents).toBe(0);
    });

    it('is tight when it only just makes it', () => {
        // by 25 Dec: $1,800 pay minus 9 days of $30 = $1,530 free; needs $1,520
        const [f] = forecastGoals(input, [{ id: 't', targetCents: 400000, deadline: '2026-12-25', savedCents: 248000 }]);
        expect(f.state).toBe('tight');
    });

    it('is short with the gap; 9 days is too soon for anything worth suggesting, so it is all still to find', () => {
        const [f] = forecastGoals(input, [{ id: 't', targetCents: 400000, deadline: '2026-12-25', savedCents: 200000 }]);
        expect(f.state).toBe('short');
        expect(f.gapCents).toBe(200000 - 153000);
        // skipping one Uber Eats in the one week left adds $17.50: under $20 and a tenth of $470
        expect(f.suggestions).toEqual([]);
        expect(f.stillToFindCents).toBe(47000);
        expect(f.projectedCents).toBe(200000 + 153000);
    });

    it('a short goal further off gets things they could actually do, tied to the goal', () => {
        // $7,000 by 1 Mar, 75 days away: about $6,150 free by then, so $850 short
        const [f] = forecastGoals(input, [{ id: 'big', targetCents: 700000, deadline: '2027-03-01', savedCents: 0 }]);
        expect(f.state).toBe('short');
        expect(f.gapCents).toBe(85000);
        // one fewer Uber Eats in each of the 10 whole weeks, and one fewer weekend away (one is due every 6 weeks)
        expect(f.suggestions).toEqual([
            { kind: 'skip_weekly', category: 'eating_out', name: 'Uber Eats', eachCents: 1750, savesCents: 17500 },
            { kind: 'one_fewer', category: 'travel', name: null, eachCents: 12000, savesCents: 12000 },
        ]);
        expect(f.stillToFindCents).toBe(f.gapCents - f.suggestions.reduce((a, w) => a + w.savesCents, 0));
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
        expect(mac.reachDate).toBe('2027-01-29');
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
    // Money in (+) and out (−) on given days, as goals see it (gainSince)
    const money = (days: Record<string, number>) => (from: string, to: string, fromAt: number | null) =>
        gainSince(Object.entries(days).map(([day, cents]) => ({ day, at: null, cents })), from, to, fromAt);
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

    it('money already in a goal is never taken back when more goes out than comes in', () => {
        // Rent and groceries went out, nothing came in: a keeps the $200 it had, b stays at $0
        const est = estimateSinceCheckpoints(goals, money({ '2026-12-05': -50000 }), TODAY);
        expect(est.get('a')).toBe(0);
        expect(est.get('b')).toBe(0);
    });

    it('a bad week only slows down what gets added next', () => {
        // $500 out on 3 Dec, then $800 in on 10 Dec: only the $300 above where it started is new money
        const est = estimateSinceCheckpoints(goals, money({ '2026-12-03': -50000, '2026-12-10': 80000 }), TODAY);
        expect(est.get('a')! + est.get('b')!).toBe(30000);
        // $800 in, then $500 out: the $800 was in the goals by then and stays
        const kept = estimateSinceCheckpoints(goals, money({ '2026-12-03': 80000, '2026-12-10': -50000 }), TODAY);
        expect(kept.get('a')! + kept.get('b')!).toBe(80000);
    });

    it('pay confirmed later on the same day as "Update what I have" still counts', () => {
        const at = Date.parse('2026-12-16T01:00:00Z'); // they said what they have in the morning
        const flows = [
            { day: TODAY, at: Date.parse('2026-12-16T00:30:00Z'), cents: -2000 }, // before: already in what they said
            { day: TODAY, at: Date.parse('2026-12-16T05:00:00Z'), cents: 48000 }, // pay confirmed in the afternoon
        ];
        const g = [{ id: 'g', targetCents: 100000, deadline: '2027-01-20', savedCents: 0, confirmedCents: 0, checkpoint: TODAY, checkpointAt: new Date(at) }];
        const est = estimateSinceCheckpoints(g, (f, t, fa) => gainSince(flows, f, t, fa), TODAY);
        expect(est.get('g')).toBe(48000);
        // A goal from before this change (no time saved) leaves that day out, as before
        const old = estimateSinceCheckpoints([{ ...g[0], checkpointAt: null }], (f, t, fa) => gainSince(flows, f, t, fa), TODAY);
        expect(old.get('g')).toBe(0);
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
        // b and c's stretch ran $80 at a loss: nothing comes off either (money in a goal stays there)
        const lossy = estimateSinceCheckpoints(mixed, money({ '2026-11-25': 50000, '2026-12-12': -8000 }), TODAY);
        expect(lossy.get('b')).toBe(0);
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

describe('what the card says', () => {
    // Weekly pay of $500 on Thursdays, rent $250 every Monday, $20 a day spending: $110 a week spare
    const T = '2026-12-17'; // a Thursday
    const days = (from: string, n: number, step: number) => Array.from({ length: n }, (_, i) => addDaysLocal(from, i * step));
    function addDaysLocal(k: string, n: number) {
        return new Date(Date.parse(k + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
    }
    const weekly: ForecastInput = {
        today: T,
        historyDays: 90,
        spendPerDayCents: 2000,
        habits: [],
        incomeEvents: days(T, 120, 7).map((day) => ({ day, cents: 50000 })),
        billEvents: days('2026-12-21', 120, 7).map((day) => ({ day, cents: 25000 })),
    };

    it('"ready by" is a day the money stays there, not a payday before rent takes it back', () => {
        // Today's pay makes $500 free today, but Monday's rent and the week's spending take most of it
        const [f] = forecastGoals(weekly, [{ id: 'g', targetCents: 30000, deadline: '2027-03-01', savedCents: 0 }]);
        expect(f.reachDate).not.toBe(T);
        expect(freeMoneyBy(weekly, f.reachDate!)).toBeGreaterThanOrEqual(30000);
        for (let d = f.reachDate!; d <= '2027-03-01'; d = addDaysLocal(d, 1)) expect(freeMoneyBy(weekly, d)).toBeGreaterThanOrEqual(30000);
    });

    it('a short goal is never short by more than the goal itself, even with no pay coming', () => {
        const noPay = { ...weekly, incomeEvents: [] };
        const [f] = forecastGoals(noPay, [{ id: 'g', targetCents: 65000, deadline: '2027-02-20', savedCents: 20000 }]);
        expect(f.state).toBe('short');
        expect(f.gapCents).toBe(45000);
        expect(f.projectedCents + f.gapCents).toBe(65000);
        expect(f.moveTo).toBeNull(); // no date fixes it, so none is offered
    });

    it('"Move the date" is a date that works, and never makes another goal short', () => {
        const goals = [
            { id: 'trip', targetCents: 150000, deadline: '2027-01-20', savedCents: 0, createdAt: '2026-12-01' },
            { id: 'fest', targetCents: 30000, deadline: '2027-02-20', savedCents: 0, createdAt: '2026-12-02' },
        ];
        const out = forecastGoals(weekly, goals);
        const trip = out.find((f) => f.id === 'trip')!;
        expect(trip.state).toBe('short');
        expect(trip.moveTo).not.toBeNull();
        expect(trip.moveTo! > '2027-01-20').toBe(true);
        const after = forecastGoals(weekly, goals.map((g) => (g.id === 'trip' ? { ...g, deadline: trip.moveTo! } : g)));
        expect(after.every((f) => f.state !== 'short')).toBe(true);
    });

    it('put aside each pay: what is left over the paydays before its date', () => {
        // Paydays 17 Dec … 11 Feb: 9 of them; $360 left to find → $40 a pay
        const [f] = forecastGoals(weekly, [{ id: 'g', targetCents: 40000, deadline: '2027-02-11', savedCents: 4000 }]);
        expect(f.paysLeft).toBe(9);
        expect(f.perPayCents).toBe(4000);
        // No payday before the date: no amount to suggest
        const [soon] = forecastGoals(weekly, [{ id: 's', targetCents: 10000, deadline: '2026-12-19', savedCents: 9000 }]);
        expect(soon.paysLeft).toBe(1); // today's
        const [none] = forecastGoals({ ...weekly, incomeEvents: [] }, [{ id: 'n', targetCents: 10000, deadline: '2026-12-19', savedCents: 9000 }]);
        expect(none.perPayCents).toBeNull();
    });
});

describe('gainSince', () => {
    const flows = [
        { day: '2026-12-02', at: null, cents: 30000 },
        { day: '2026-12-05', at: null, cents: -50000 },
        { day: '2026-12-09', at: null, cents: 40000 },
    ];
    it('is the most the money has added up to since then, never below $0', () => {
        expect(gainSince(flows, '2026-12-01', '2026-12-16', null)).toBe(30000);
        expect(gainSince(flows, '2026-12-03', '2026-12-16', null)).toBe(0);
        expect(gainSince(flows, '2026-12-05', '2026-12-16', null)).toBe(40000);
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
        const goal = { id: 'g', targetCents: 400000, deadline: '2027-01-15', savedCents: 100000 };
        const base = input;
        const before = forecastGoals({ ...base, incomeEvents: [...base.incomeEvents, ...expectedIncome([{ day: '2026-12-11', cents: 90000 }], today).events] }, [goal]);
        const after = forecastGoals(base, [{ ...goal, savedCents: 190000 }]);
        expect(after[0].gapCents).toBe(before[0].gapCents);
    });
});

describe('suggestions', () => {
    const h = (o: Partial<SpendHabit>): SpendHabit => ({ category: 'eating_out', kind: 'weekly', timesPerWeek: 3, typicalCents: 1500, everyWeeks: null, topName: null, ...o });

    it('a habit: skip one a week, priced from their own typical cost, over the whole weeks left', () => {
        expect(suggestionsFor([h({ topName: 'Uber Eats' })], 70, 50000)).toEqual([
            { kind: 'skip_weekly', category: 'eating_out', name: 'Uber Eats', eachCents: 1500, savesCents: 15000 },
        ]);
        // 69 days is 9 whole weeks
        expect(suggestionsFor([h({})], 69, 50000)[0].savesCents).toBe(13500);
    });

    it('never groceries, rent or subscriptions, and never something bought once a week', () => {
        const habits = [
            h({ category: 'groceries', timesPerWeek: 3 }),
            h({ category: 'subscriptions', timesPerWeek: 3 }),
            h({ category: 'rent', timesPerWeek: 3 }),
            h({ category: 'shopping', timesPerWeek: 1 }),
        ];
        expect(suggestionsFor(habits, 70, 50000)).toEqual([]);
    });

    it('something occasional: one fewer, only if one is due before the date', () => {
        const trip = h({ category: 'travel', kind: 'now_and_then', timesPerWeek: 0, typicalCents: 12000, everyWeeks: 6 });
        expect(suggestionsFor([trip], 70, 50000)).toEqual([{ kind: 'one_fewer', category: 'travel', name: null, eachCents: 12000, savesCents: 12000 }]);
        expect(suggestionsFor([trip], 28, 50000)).toEqual([]);
    });

    it('nothing under $20, or under a tenth of what is missing', () => {
        expect(suggestionsFor([h({ typicalCents: 500 })], 21, 10000)).toEqual([]); // $15
        expect(suggestionsFor([h({})], 70, 300000)).toEqual([]); // $150 of a $3,000 gap
        expect(suggestionsFor([h({})], 70, 100000)).toHaveLength(1); // $150 of $1,000
    });

    it('at most 3, biggest first', () => {
        const habits = [
            h({ category: 'eating_out', typicalCents: 1500 }),
            h({ category: 'shopping', typicalCents: 4000 }),
            h({ category: 'entertainment', typicalCents: 2500 }),
            h({ category: 'personal_care', typicalCents: 2000 }),
        ];
        expect(suggestionsFor(habits, 70, 50000).map((w) => w.category)).toEqual(['shopping', 'entertainment', 'personal_care']);
    });
});
