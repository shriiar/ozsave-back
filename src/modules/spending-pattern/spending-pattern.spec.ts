import { describe, expect, it } from '@jest/globals';
import {
    findMonthly, findOneOffs, normalizeName, PatternCost, PatternInput, spendingPattern, weekStartOf, weightedQuantile, WeekAnswer,
} from './spending-pattern';
import { addDays } from '../income/pay-schedule';

// Thursday. This week started Monday 14 Dec; last week is 7–13 Dec.
const TODAY = '2026-12-17';
const THIS_MONDAY = '2026-12-14';
/** The Monday `n` weeks back (1 = last week) */
const mon = (n: number) => addDays(THIS_MONDAY, -7 * n);

let nextId = 0;
const cost = (day: string, dollars: number, category = 'groceries', name = category): PatternCost => ({
    id: `c${++nextId}`,
    day,
    cents: Math.round(dollars * 100),
    category,
    name,
});

/** A usual week for Sam: groceries Monday, Uber Eats three times, the bus once. $131 on 5 days. */
const samWeek = (n: number): PatternCost[] => [
    cost(addDays(mon(n), 0), 70, 'groceries', 'Coles'),
    cost(addDays(mon(n), 1), 12, 'eating_out', 'Uber Eats'),
    cost(addDays(mon(n), 2), 25, 'transport', 'Opal'),
    cost(addDays(mon(n), 3), 12, 'eating_out', 'Uber Eats'),
    cost(addDays(mon(n), 5), 12, 'eating_out', 'uber eats'),
];
const weeksOf = (from: number, to: number, week: (n: number) => PatternCost[]) => {
    const out: PatternCost[] = [];
    for (let n = from; n <= to; n++) out.push(...week(n));
    return out;
};
const run = (costs: PatternCost[], extra: Partial<PatternInput> = {}) =>
    spendingPattern({ costs, today: TODAY, historyFrom: mon(20), ...extra });

describe('helpers', () => {
    it('weeks start on Monday', () => {
        expect(weekStartOf('2026-12-17')).toBe('2026-12-14');
        expect(weekStartOf('2026-12-14')).toBe('2026-12-14');
        expect(weekStartOf('2026-12-20')).toBe('2026-12-14'); // Sunday belongs to the week before
    });

    it('names match however they are typed', () => {
        expect(normalizeName('Uber Eats')).toBe(normalizeName('ubereats'));
        expect(normalizeName(' UBER-EATS! ')).toBe('ubereats');
        expect(normalizeName('Café 23')).toBe('café23');
    });

    it('weighted quantile: halfway between two equal weeks, leaning to the heavier one', () => {
        expect(weightedQuantile([100, 200], [1, 1], 0.5)).toBe(150);
        expect(weightedQuantile([100, 200], [3, 1], 0.5)).toBeLessThan(150);
        expect(weightedQuantile([5, 1, 3, 2, 4], [1, 1, 1, 1, 1], 0.5)).toBe(3);
        expect(weightedQuantile([7], [1], 0.25)).toBe(7);
    });
});

describe('the usual week', () => {
    it('a steady logger: their usual week, every category as they know it', () => {
        const p = run(weeksOf(1, 12, samWeek));
        expect(p.status).toBe('solid');
        expect(p.normalWeeks).toBe(12);
        expect(p.weeksLooked).toBe(12);
        expect(p.usualWeek).toEqual({ lowCents: 13100, typicalCents: 13100, highCents: 13100 });
        const eating = p.categories.find((c) => c.category === 'eating_out')!;
        expect(eating).toMatchObject({ kind: 'weekly', weeklyCents: 3600, weeklyHighCents: 3600, timesPerWeek: 3, typicalCents: 1200, topName: 'Uber Eats' });
        expect(p.categories.find((c) => c.category === 'groceries')).toMatchObject({ kind: 'weekly', weeklyCents: 7000, timesPerWeek: 1 });
        expect(p.nowAndThenWeeklyCents).toBe(0);
        expect(p.planning).toEqual({ perDayCents: 13100 / 7, rough: false });
    });

    it('partly logged weeks do not drag it down (a week with only a coffee says nothing)', () => {
        const costs = weeksOf(3, 12, samWeek);
        costs.push(cost(addDays(mon(2), 2), 5, 'eating_out', 'Coffee'));
        costs.push(cost(addDays(mon(1), 4), 5, 'eating_out', 'Coffee'));
        const p = run(costs);
        expect(p.normalWeeks).toBe(10);
        expect(p.usualWeek!.typicalCents).toBe(13100);
        // and last week gets asked about
        expect(p.check).toEqual({ weekStart: mon(1), reason: 'few_days', category: null });
    });

    it('someone who logs one big shop a week is judged by their own habit, not asked every week', () => {
        const p = run(weeksOf(1, 8, (n) => [cost(addDays(mon(n), 5), 150, 'groceries', 'Aldi')]));
        expect(p.status).toBe('solid');
        expect(p.normalWeeks).toBe(8);
        expect(p.usualWeek!.typicalCents).toBe(15000);
        expect(p.check).toBeNull();
    });

    it('a week without the groceries they always log looks light and is left out', () => {
        const costs = weeksOf(2, 9, samWeek);
        // Last week: everything but the groceries
        costs.push(...samWeek(1).filter((c) => c.category !== 'groceries'));
        const p = run(costs);
        expect(p.normalWeeks).toBe(8);
        expect(p.check).toEqual({ weekStart: mon(1), reason: 'missing_category', category: 'groceries' });
        expect(p.usualWeek!.typicalCents).toBe(13100);
    });

    it('recent weeks count more: spending that went down shows lower than the plain middle', () => {
        // 6 older weeks of $200, then 5 recent weeks of $100
        const costs = [
            ...weeksOf(6, 11, (n) => [cost(addDays(mon(n), 0), 100), cost(addDays(mon(n), 2), 100)]),
            ...weeksOf(1, 5, (n) => [cost(addDays(mon(n), 0), 50), cost(addDays(mon(n), 2), 50)]),
        ];
        const p = run(costs);
        expect(p.normalWeeks).toBe(11);
        expect(p.usualWeek!.typicalCents).toBeLessThan(15000);
        expect(p.usualWeek!.lowCents).toBe(10000);
    });

    it('a range: lowest to highest with few weeks, the middle half with 5 or more', () => {
        const week = (dollars: number) => (n: number) => [cost(addDays(mon(n), 0), dollars / 2), cost(addDays(mon(n), 3), dollars / 2)];
        const few = run([...week(100)(1), ...week(300)(2), ...week(200)(3)]);
        expect(few.status).toBe('building');
        expect(few.usualWeek!.lowCents).toBe(10000);
        expect(few.usualWeek!.highCents).toBe(30000);

        const many = run([1, 2, 3, 4, 5, 6, 7, 8].flatMap((n) => week(100 + 20 * n)(n)));
        expect(many.status).toBe('solid');
        expect(many.usualWeek!.lowCents).toBeGreaterThan(12000);
        expect(many.usualWeek!.highCents).toBeLessThan(26000);
        expect(many.usualWeek!.lowCents).toBeLessThan(many.usualWeek!.typicalCents);
        expect(many.usualWeek!.typicalCents).toBeLessThan(many.usualWeek!.highCents);
    });
});

describe('asking about a light week', () => {
    const base = () => weeksOf(2, 9, samWeek);

    it('nothing logged last week: asked', () => {
        expect(run(base()).check).toEqual({ weekStart: mon(1), reason: 'nothing_logged', category: null });
    });

    it('"Quiet week" counts it as it is', () => {
        const answers: WeekAnswer[] = [{ weekStart: mon(1), answer: 'quiet' }];
        const p = run(base(), { answers });
        expect(p.normalWeeks).toBe(9);
        expect(p.check).toBeNull();
    });

    it('"Add what I missed" counts it with their rough amount', () => {
        const costs = [...base(), cost(addDays(mon(1), 1), 20, 'eating_out')];
        const answers: WeekAnswer[] = [{ weekStart: mon(1), answer: 'added', cents: 11100 }];
        const p = run(costs, { answers });
        expect(p.normalWeeks).toBe(9);
        expect(p.check).toBeNull();
        // $20 logged + $111 added is a usual $131 week
        expect(p.usualWeek!.typicalCents).toBe(13100);
    });

    it('"Missed some" leaves it out, even a week that looked fine', () => {
        const answers: WeekAnswer[] = [{ weekStart: mon(3), answer: 'missed' }];
        const p = run(weeksOf(1, 9, samWeek), { answers });
        expect(p.normalWeeks).toBe(8);
    });

    it('not asked before there is a pattern, or when they have stopped logging', () => {
        expect(run(samWeek(2)).check).toBeNull();
        const stale = run(weeksOf(5, 12, samWeek));
        expect(stale.status).toBe('stale');
        expect(stale.check).toBeNull();
    });
});

describe('one-offs', () => {
    it('a laptop is set aside: the usual week does not move', () => {
        const costs = [
            ...weeksOf(1, 10, samWeek),
            ...[2, 5, 8].map((n) => cost(addDays(mon(n), 4), 40, 'shopping', 'Kmart')),
        ];
        const before = run(costs);
        const laptop = cost(addDays(mon(4), 2), 1400, 'shopping', 'MacBook');
        const after = run([...costs, laptop]);
        expect(after.usualWeek).toEqual(before.usualWeek);
        expect(after.oneOffs).toEqual([{ costId: laptop.id, name: 'MacBook', category: 'shopping', day: laptop.day, cents: 140000, counted: false }]);
        // and it doesn't make shopping look big for weeks
        expect(after.categories.find((c) => c.category === 'shopping')).toEqual(before.categories.find((c) => c.category === 'shopping'));
    });

    it('they can say "count it"', () => {
        const laptop = cost(addDays(mon(4), 2), 1400, 'shopping', 'MacBook');
        const p = run([...weeksOf(1, 10, samWeek), laptop], { oneOffChoices: [{ costId: laptop.id, counted: true }] });
        expect(p.oneOffs[0].counted).toBe(true);
        expect(p.categories.some((c) => c.category === 'shopping')).toBe(true);
    });

    it('a first big cost in a new category needs $400 to be a one-off', () => {
        const flagged = findOneOffs([cost(TODAY, 450, 'travel'), cost(TODAY, 350, 'health')]);
        expect([...flagged.values()].map((o) => o.category)).toEqual(['travel']);
    });

    it('two big tuition instalments are one-offs, not the usual cost of education', () => {
        const flagged = findOneOffs([
            cost(mon(11), 2250, 'education', 'Tuition fees'),
            cost(addDays(mon(11), 1), 25, 'education', 'Assignment'),
            cost(mon(7), 2250, 'education', 'Tuition fees'),
        ]);
        expect([...flagged.values()].map((o) => o.cents)).toEqual([225000, 225000]);
    });

    it('…and they do not become a $2,250 usual week', () => {
        const costs = [
            ...weeksOf(1, 10, samWeek),
            cost(addDays(mon(9), 2), 2250, 'education', 'Tuition fees'),
            cost(addDays(mon(9), 3), 25, 'education', 'Assignment'),
            cost(addDays(mon(5), 2), 2250, 'education', 'Tuition fees'),
        ];
        const p = run(costs);
        expect(p.oneOffs.map((o) => o.name)).toEqual(['Tuition fees', 'Tuition fees']);
        expect(p.usualWeek!.highCents).toBeLessThan(20_000);
        expect(p.planning.perDayCents * 7).toBeLessThan(20_000);
    });

    it('a big amount seen every week is their usual, not a one-off', () => {
        const shops = [1, 2, 3, 4, 5].map((n) => cost(mon(n), 450, 'groceries', 'Costco'));
        expect(findOneOffs([...shops, cost(mon(2), 30, 'groceries', 'Coles')]).size).toBe(0);
    });

    it('rent logged by hand is never a one-off', () => {
        expect(findOneOffs([cost(TODAY, 900, 'rent')]).size).toBe(0);
    });

    it('a one-off this week is shown apart and does not make the week look fast', () => {
        const tv = cost(addDays(THIS_MONDAY, 1), 900, 'shopping', 'TV');
        const p = run([...weeksOf(1, 10, samWeek), ...samWeek(0).filter((c) => c.day <= TODAY), tv]);
        expect(p.thisWeek.oneOffs).toEqual([{ costId: tv.id, name: 'TV', cents: 90000 }]);
        expect(p.thisWeek.spentCents).toBe(7000 + 1200 + 2500 + 1200);
        expect(p.thisWeek.pace).toBe('on_track');
    });
});

describe('now-and-then spending', () => {
    it('a trip every 6 weeks is "about every 6 weeks, ~$120", and goals plan for it spread out', () => {
        const costs = [...weeksOf(1, 12, samWeek), cost(addDays(mon(3), 5), 120, 'travel', 'Train to Newcastle'), cost(addDays(mon(9), 5), 120, 'travel', 'Train')];
        const p = run(costs);
        const travel = p.categories.find((c) => c.category === 'travel')!;
        expect(travel).toMatchObject({ kind: 'now_and_then', everyWeeks: 6, typicalCents: 12000, weeklyCents: 2000 });
        expect(p.nowAndThenWeeklyCents).toBe(2000);
        expect(p.usualWeek!.typicalCents).toBe(13100); // not in the usual week
        expect(p.planning.perDayCents).toBeCloseTo((13100 + 2000) / 7);
        // every-week ones first
        expect(p.categories[p.categories.length - 1].category).toBe('travel');
    });
});

describe('this week', () => {
    const history = weeksOf(1, 10, samWeek);

    it('spending faster than usual by Thursday, and what is already past its usual week', () => {
        const p = run([
            ...history,
            cost(addDays(THIS_MONDAY, 0), 70, 'groceries'),
            ...[0, 1, 2, 3].flatMap((d) => [cost(addDays(THIS_MONDAY, d), 20, 'eating_out'), cost(addDays(THIS_MONDAY, d), 15, 'eating_out')]),
        ]);
        expect(p.thisWeek.spentCents).toBe(7000 + 14000);
        expect(p.thisWeek.pace).toBe('faster');
        expect(p.thisWeek.above.map((a) => a.category)).toEqual(['eating_out']);
        expect(p.thisWeek.above.length).toBeLessThanOrEqual(2);
    });

    it('a usual purchase on its usual day is not "above your usual"', () => {
        // Kmart most Thursdays, ~$20: a $28 trip on Thursday is within a usual week
        const kmart = weeksOf(1, 10, (n) => [...samWeek(n), cost(addDays(mon(n), 3), n % 2 ? 15 : 25, 'shopping', 'Kmart')]);
        const p = run([...kmart, ...samWeek(0).filter((c) => c.day <= TODAY), cost(TODAY, 28, 'shopping', 'Kmart')]);
        expect(p.thisWeek.above).toEqual([]);
        // but $45 is past her biggest usual shopping week ($25) by more than $10 and a quarter
        const q = run([...kmart, cost(TODAY, 45, 'shopping', 'Kmart')]);
        const shopping = q.categories.find((c) => c.category === 'shopping')!;
        expect(shopping.weeklyHighCents).toBe(2500);
        expect(q.thisWeek.above).toEqual([{ category: 'shopping', spentCents: 4500, usualCents: shopping.weeklyCents }]);
    });

    it('on track when it matches their usual days', () => {
        const p = run([...history, ...samWeek(0).filter((c) => c.day <= TODAY)]);
        expect(p.thisWeek.pace).toBe('on_track');
        expect(p.thisWeek.above).toEqual([]);
    });

    it('quieter than usual by Thursday, but nothing said early in the week', () => {
        expect(run([...history, cost(THIS_MONDAY, 5, 'eating_out')]).thisWeek.pace).toBe('quieter');
        const monday = spendingPattern({ costs: history, today: THIS_MONDAY, historyFrom: mon(20) });
        expect(monday.thisWeek.pace).toBeNull();
        const tuesday = spendingPattern({ costs: [...history, cost(THIS_MONDAY, 2, 'eating_out')], today: addDays(THIS_MONDAY, 1), historyFrom: mon(20) });
        expect(tuesday.thisWeek.pace).toBe('on_track');
    });

    it('uses their own weekday habit: groceries on Monday is expected by Monday', () => {
        const p = spendingPattern({ costs: [...history, ...samWeek(0).filter((c) => c.day === THIS_MONDAY)], today: THIS_MONDAY, historyFrom: mon(20) });
        expect(p.weekdayShares[0]).toBeGreaterThan(1 / 7);
        expect(p.thisWeek.pace).toBe('on_track');
    });
});

describe('new and lapsed people', () => {
    it('learning: under 2 normal weeks, no comparison, a rough daily average for goals', () => {
        const p = spendingPattern({ costs: [cost(addDays(TODAY, -3), 70), cost(addDays(TODAY, -2), 14, 'eating_out')], today: TODAY, historyFrom: addDays(TODAY, -4) });
        expect(p.status).toBe('learning');
        expect(p.usualWeek).toBeNull();
        expect(p.thisWeek.pace).toBeNull();
        expect(p.thisWeek.expectedByToday).toBeNull();
        expect(p.thisWeek.spentCents).toBe(8400);
        // $84 over at least 7 days
        expect(p.planning).toEqual({ perDayCents: 1200, rough: true });
    });

    it('stale: nothing logged for 3+ weeks, the old pattern stays but says nothing about this week', () => {
        const p = run(weeksOf(5, 12, samWeek));
        expect(p.status).toBe('stale');
        expect(p.usualWeek!.typicalCents).toBe(13100);
        expect(p.thisWeek.pace).toBeNull();
        expect(p.planning.rough).toBe(false);
    });

    it('joined mid-week: weeks before joining are not looked at', () => {
        const p = spendingPattern({ costs: samWeek(1), today: TODAY, historyFrom: addDays(mon(1), 2) });
        expect(p.weeksLooked).toBe(1);
    });
});

describe('looks monthly', () => {
    const spotify = (days: number[], amounts = days.map(() => 13)) => days.map((d, i) => cost(addDays(TODAY, -d), amounts[i], 'subscriptions', 'Spotify'));

    it('the same thing about a month apart: maybe a bill', () => {
        expect(findMonthly(spotify([70, 40, 10]), TODAY)).toEqual([{ name: 'Spotify', category: 'subscriptions', cents: 1300, lastDay: addDays(TODAY, -10) }]);
    });

    it('not when the amount changes a lot, it is weekly, or it stopped', () => {
        expect(findMonthly(spotify([70, 40, 10], [13, 25, 13]), TODAY)).toEqual([]);
        expect(findMonthly(spotify([21, 14, 7]), TODAY)).toEqual([]);
        expect(findMonthly(spotify([150, 120, 90]), TODAY)).toEqual([]);
        expect(findMonthly(spotify([40, 10]), TODAY)).toEqual([]);
    });
});

// Random checks: each is something a person would notice if it broke
describe('random checks', () => {
    let seed = 20261217;
    const rnd = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
    const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    const pick = <T>(xs: T[]) => xs[int(0, xs.length - 1)];
    const CATS = ['groceries', 'eating_out', 'transport', 'shopping', 'entertainment', 'travel', 'personal_care', 'rent'];
    const NAMES = ['Coles', 'Uber Eats', 'Opal', 'Kmart', 'Cinema', 'Flight', 'Haircut', 'Rent', 'coffee'];

    function randomPerson(): PatternInput {
        const weeks = int(0, 14);
        const loggingRate = rnd(); // some people log every week, some hardly ever
        const costs: PatternCost[] = [];
        for (let n = 0; n <= weeks; n++) {
            if (n > 0 && rnd() > loggingRate) continue;
            const k = int(0, 12);
            for (let i = 0; i < k; i++) {
                const day = addDays(mon(n), int(0, 6));
                if (day > TODAY) continue;
                const big = rnd() < 0.03;
                costs.push(cost(day, big ? int(200, 3000) : int(2, 120), pick(CATS), pick(NAMES)));
            }
        }
        const answers: WeekAnswer[] = [];
        for (let n = 1; n <= weeks; n++) {
            if (rnd() < 0.15) answers.push({ weekStart: mon(n), answer: pick(['quiet', 'missed', 'added'] as const), cents: int(0, 20000) });
        }
        return { costs, today: TODAY, historyFrom: mon(weeks + int(0, 2)), answers };
    }

    const RUNS = 1500;
    const people = Array.from({ length: RUNS }, randomPerson);

    it('the range is in order and nothing is negative', () => {
        for (const input of people) {
            const p = spendingPattern(input);
            if (p.usualWeek) {
                expect(p.usualWeek.lowCents).toBeGreaterThanOrEqual(0);
                expect(p.usualWeek.lowCents).toBeLessThanOrEqual(p.usualWeek.typicalCents);
                expect(p.usualWeek.typicalCents).toBeLessThanOrEqual(p.usualWeek.highCents);
            }
            expect(Number.isFinite(p.planning.perDayCents)).toBe(true);
            expect(p.planning.perDayCents).toBeGreaterThanOrEqual(0);
            expect(p.nowAndThenWeeklyCents).toBeGreaterThanOrEqual(0);
            expect(p.thisWeek.spentCents).toBeGreaterThanOrEqual(0);
            expect(p.normalWeeks).toBeLessThanOrEqual(p.weeksLooked);
            expect(p.weeksLooked).toBeLessThanOrEqual(12);
            expect(p.thisWeek.above.length).toBeLessThanOrEqual(2);
            expect(new Set(p.categories.map((c) => c.category)).size).toBe(p.categories.length);
            for (const s of p.weekdayShares) expect(s).toBeGreaterThan(0);
            expect(p.weekdayShares.reduce((a, b) => a + b, 0)).toBeCloseTo(1);
        }
    });

    it('"learning" exactly when there are fewer than 2 normal weeks, and only then is the plan rough', () => {
        for (const input of people) {
            const p = spendingPattern(input);
            expect(p.status === 'learning').toBe(p.normalWeeks < 2);
            expect(p.planning.rough).toBe(p.status === 'learning');
            expect(p.usualWeek === null).toBe(p.status === 'learning');
        }
    });

    it('"Missed some" never adds a normal week, "Quiet week" never takes one away', () => {
        for (const input of people) {
            const p = spendingPattern(input);
            const unanswered = Array.from({ length: p.weeksLooked }, (_, i) => mon(i + 1)).filter((w) => !input.answers!.some((a) => a.weekStart === w));
            if (!unanswered.length) continue;
            const week = pick(unanswered);
            const missed = spendingPattern({ ...input, answers: [...input.answers!, { weekStart: week, answer: 'missed' }] });
            const quiet = spendingPattern({ ...input, answers: [...input.answers!, { weekStart: week, answer: 'quiet' }] });
            expect(missed.normalWeeks).toBeLessThanOrEqual(p.normalWeeks);
            expect(quiet.normalWeeks).toBeGreaterThanOrEqual(p.normalWeeks);
        }
    });

    it('the order costs arrive in changes nothing', () => {
        for (const input of people.slice(0, 300)) {
            const shuffled = [...input.costs].sort(() => rnd() - 0.5);
            expect(spendingPattern({ ...input, costs: shuffled })).toEqual(spendingPattern(input));
        }
    });

    it('how big a one-off is never changes the usual week', () => {
        for (const input of people) {
            if (!input.costs.length) continue;
            const target = pick(input.costs);
            const oneOffChoices = [{ costId: target.id, counted: false }];
            const withAmount = (cents: number) =>
                spendingPattern({ ...input, costs: input.costs.map((c) => (c.id === target.id ? { ...c, cents } : c)), oneOffChoices });
            const small = withAmount(1);
            const huge = withAmount(500_000);
            // Other big buys are judged against their category's typical cost, which this one is part of
            const others = (x: typeof small) => x.oneOffs.filter((o) => o.costId !== target.id).map((o) => o.costId).sort();
            if (JSON.stringify(others(small)) !== JSON.stringify(others(huge))) continue;
            expect(huge.usualWeek).toEqual(small.usualWeek);
            expect(huge.normalWeeks).toBe(small.normalWeeks);
            expect(huge.thisWeek.spentCents).toBe(small.thisWeek.spentCents);
            expect(huge.planning).toEqual(small.planning);
        }
    });

    it('asked about last week only when it is not already a normal week and has no answer', () => {
        for (const input of people) {
            const p = spendingPattern(input);
            if (!p.check) continue;
            expect(p.check.weekStart).toBe(mon(1));
            expect(input.answers!.some((a) => a.weekStart === mon(1))).toBe(false);
            const quiet = spendingPattern({ ...input, answers: [...input.answers!, { weekStart: mon(1), answer: 'quiet' }] });
            expect(quiet.normalWeeks).toBe(p.normalWeeks + 1);
            expect(quiet.check).toBeNull();
        }
    });
});
