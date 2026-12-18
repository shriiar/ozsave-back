// Spending pattern: what someone usually spends outside their bills, worked out from what they log by
// hand. Kept free of the database so it can be tested on its own. Used by the dashboard ("this week vs
// your usual") and by goals (how much everyday spending to plan for).
//
// Why it works the way it does (sources in reports/Usual spending pattern research.md, mobile repo):
//  - People log by hand, and partly logged weeks are normal: a week where only a coffee got logged says
//    nothing about what they spent. So only weeks that look properly logged count ("normal weeks"),
//    judged against the person's own logging habit, and they're asked about a light week once.
//  - One big buy (a laptop) isn't "usual": it's set aside as a one-off and shown on its own.
//  - Groceries happen every week, a trip every couple of months: everyday categories are a weekly
//    amount, now-and-then ones are "about every N weeks, ~$X".
//  - The usual week is a range (the middle half of normal weeks), with recent weeks counting a bit more.
//  - Only the person's own logs are used: nothing is borrowed from other users.
//
// Weeks run Monday to Sunday. Only the person's share of costs counts, and costs made by bills are left
// out before they get here (bills are counted on their own, on their due days).
// Numbers marked TUNE are starting values from the research, to check against real data.
import { addDays } from '../income/pay-schedule';

const MS_DAY = 86_400_000;
const toMs = (key: string) => Date.parse(`${key}T00:00:00.000Z`);
const daysBetween = (from: string, to: string) => Math.round((toMs(to) - toMs(from)) / MS_DAY);

/** How many complete weeks back the pattern looks */
export const PATTERN_WEEKS = 12;
/** One-off: at least this much (TUNE) … */
export const ONE_OFF_MIN_CENTS = 20_000;
/** … and at least this many times the person's typical cost in that category (TUNE) … */
export const ONE_OFF_TIMES_TYPICAL = 3;
/** … or, with fewer than 3 costs in the category to compare with, at least this much (TUNE) */
export const ONE_OFF_ALONE_CENTS = 40_000;
/** Costs within this share of each other are "the same amount" (a second tuition instalment, two flights) (TUNE) … */
export const ONE_OFF_ALIKE_SHARE = 0.1;
/** … and a big amount seen fewer than this many times isn't what a usual cost in its category looks like (TUNE) */
export const ONE_OFF_ALIKE_MAX = 2;
/** Fixed costs are never one-offs: a first rent payment logged by hand is not a splurge */
export const NEVER_ONE_OFF = ['rent', 'utilities', 'insurance'];
/** A normal week has at least half the person's usual number of costs (TUNE) … */
export const NORMAL_WEEK_COUNT_SHARE = 0.5;
/** … on at least this many different days, or fewer if they usually log on fewer days (TUNE) */
export const NORMAL_WEEK_MIN_DAYS = 3;
/** A category in at least this share of normal weeks is an every-week one (TUNE) */
export const EVERY_WEEK_SHARE = 0.5;
/** A week missing a category the person logs in at least this share of normal weeks looks light (TUNE) … */
export const REGULAR_CATEGORY_SHARE = 0.75;
/** … once there are at least this many weeks to tell */
export const REGULAR_CATEGORY_MIN_WEEKS = 4;
/** Each week back counts this much less than the one after it: 4 weeks back counts about half (TUNE) */
export const WEEK_WEIGHT = 0.8;
/** Under this many normal weeks the pattern is still learning */
export const MIN_NORMAL_WEEKS = 2;
/** From this many normal weeks the range is the middle half; below it, lowest to highest */
export const SOLID_NORMAL_WEEKS = 5;
/** Nothing logged for this many days: the pattern is from before then */
export const STALE_DAYS = 21;
/** The person's own weekday habit is used from this many normal weeks … */
export const WEEKDAY_MIN_WEEKS = 4;
/** … mixed with an even week as if the even week were this many weeks of data: the more weeks they have,
 *  the more their own habit counts (TUNE) */
export const WEEKDAY_PRIOR_WEEKS = 2;
/** Pace only says faster or quieter when it's clearly so: at least this much … (TUNE) */
export const PACE_MARGIN_CENTS = 1_000;
/** … and this share of what's expected by today (TUNE) */
export const PACE_MARGIN_SHARE = 0.1;
/** A category is "above your usual" once this week is already past the top of its usual whole week (the
 *  high end of its range), by at least this much … (TUNE). A whole week, not "by today": one purchase makes
 *  a category too lumpy to judge by weekday (the usual Thursday Kmart trip isn't "above usual" on
 *  Thursday). The high end, not the middle: for a category that varies, its bigger weeks are usual too. */
export const ABOVE_MIN_CENTS = 1_000;
/** … and at least this many times that high end (TUNE) */
export const ABOVE_TIMES = 1.25;
/** "Quieter than usual" isn't said before this day of the week (0 = Monday): early in the week is too soon */
export const QUIETER_FROM_DAY = 3;
/** "Looks monthly": at least this many, this many days apart, amounts this close (TUNE) */
export const MONTHLY_MIN_TIMES = 3;
export const MONTHLY_GAP_DAYS: [number, number] = [26, 35];
export const MONTHLY_AMOUNT_TOLERANCE = 0.1;
/** A daily average never divides by fewer days than this, so a first big shop doesn't look like a habit */
const MIN_DIVISOR_DAYS = 7;

export type PatternCost = {
    id: string;
    /** 'YYYY-MM-DD' */
    day: string;
    /** The person's share */
    cents: number;
    category: string;
    name: string;
};

/** What the person said about a week that looked light */
export type WeekAnswer = {
    /** The Monday, 'YYYY-MM-DD' */
    weekStart: string;
    /** quiet: it really was a quiet week · missed: some costs weren't logged · added: a rough amount for what was missed */
    answer: 'quiet' | 'missed' | 'added';
    cents?: number;
};

/** The person's call on a cost: count it as usual spending, or keep it as a one-off */
export type OneOffChoice = { costId: string; counted: boolean };

export type PatternInput = {
    costs: PatternCost[];
    /** 'YYYY-MM-DD' */
    today: string;
    /** The first day there's history for (joining, or the oldest thing entered) */
    historyFrom: string;
    answers?: WeekAnswer[];
    oneOffChoices?: OneOffChoice[];
};

export type PatternStatus = 'learning' | 'building' | 'solid' | 'stale';

export type PatternCategory = {
    category: string;
    kind: 'weekly' | 'now_and_then';
    /** Usual a week (weekly), or spread over the weeks (now_and_then) */
    weeklyCents: number;
    /** The high end of a usual week for it (weekly; same as weeklyCents for now_and_then) */
    weeklyHighCents: number;
    /** How many a usual week (weekly) */
    timesPerWeek: number;
    /** A single cost (weekly), or one time it happens (now_and_then) */
    typicalCents: number;
    /** About every how many weeks (now_and_then) */
    everyWeeks: number | null;
    /** The name, when one clearly stands out (3+ times, at least half the category's costs) */
    topName: string | null;
};

export type PatternOneOff = { costId: string; name: string; category: string; day: string; cents: number; counted: boolean };

export type SpendingPattern = {
    status: PatternStatus;
    /** Weeks the usual is based on */
    normalWeeks: number;
    /** Complete weeks looked at */
    weeksLooked: number;
    lastLoggedDay: string | null;
    /** Every-week spending in a usual week */
    usualWeek: { lowCents: number; typicalCents: number; highCents: number } | null;
    /** Now-and-then spending, spread per week */
    nowAndThenWeeklyCents: number;
    categories: PatternCategory[];
    oneOffs: PatternOneOff[];
    thisWeek: {
        /** Monday */
        from: string;
        /** Sunday */
        to: string;
        /** Every-week spending so far (and anything new), one-offs left out */
        spentCents: number;
        expectedByToday: { lowCents: number; highCents: number } | null;
        pace: 'faster' | 'on_track' | 'quieter' | null;
        /** Categories already past the top of their usual whole week, most over first (at most 2); usualCents is the typical week */
        above: { category: string; spentCents: number; usualCents: number }[];
        oneOffs: { costId: string; name: string; cents: number }[];
        /** Now-and-then spending so far */
        nowAndThenCents: number;
    };
    /** Last week looked light and they haven't said: ask once */
    check: { weekStart: string; reason: 'nothing_logged' | 'few_days' | 'missing_category'; category: string | null } | null;
    /** The same thing about a month apart, logged as a cost: maybe it's a bill */
    looksMonthly: { name: string; category: string; cents: number; lastDay: string }[];
    /** What goals plan with: the top of the usual range plus now-and-then, per day */
    planning: { perDayCents: number; rough: boolean };
    /** Share of a usual week spent by each weekday, Monday first */
    weekdayShares: number[];
};

/** Lowercase letters and digits only, so "Uber Eats" and "ubereats" are the same thing */
export const normalizeName = (name: string) => String(name ?? '').toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** The Monday on or before a day */
export const weekStartOf = (day: string) => {
    const dow = new Date(toMs(day)).getUTCDay(); // 0 = Sunday
    return addDays(day, -((dow + 6) % 7));
};

/** 0 = Monday … 6 = Sunday */
const weekdayOf = (day: string) => (new Date(toMs(day)).getUTCDay() + 6) % 7;

export function median(values: number[]): number {
    if (!values.length) return 0;
    const s = [...values].sort((a, b) => a - b);
    const mid = Math.floor(s.length / 2);
    return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/**
 * Weighted quantile (q from 0 to 1). Each value sits at the middle of its share of the total weight and
 * the answer is read off between them, so with equal weights the median of [a, b] is halfway.
 */
export function weightedQuantile(values: number[], weights: number[], q: number): number {
    if (!values.length) return 0;
    const pairs = values.map((v, i) => [v, weights[i]] as const).sort((a, b) => a[0] - b[0]);
    const total = pairs.reduce((a, p) => a + p[1], 0);
    if (total <= 0) return median(values);
    let cum = 0;
    const pos = pairs.map(([, w]) => {
        const p = (cum + w / 2) / total;
        cum += w;
        return p;
    });
    if (q <= pos[0]) return pairs[0][0];
    for (let i = 1; i < pairs.length; i++) {
        if (q <= pos[i]) {
            const t = (q - pos[i - 1]) / (pos[i] - pos[i - 1]);
            return pairs[i - 1][0] + t * (pairs[i][0] - pairs[i - 1][0]);
        }
    }
    return pairs[pairs.length - 1][0];
}

/**
 * Big buys the person didn't say to count. A choice the person made always wins.
 * "Typical" is the category's other costs. A big amount seen only once or twice (two tuition instalments
 * of $2,250 next to a $25 assignment) is left out of what it's compared with, or it would make itself look
 * typical. Seen 3+ times, it is the usual cost there (a big weekly shop).
 */
export function findOneOffs(costs: PatternCost[], choices: OneOffChoice[] = []): Map<string, PatternOneOff> {
    const chosen = new Map(choices.map((c) => [c.costId, c.counted]));
    const byCategory = new Map<string, number[]>();
    for (const c of costs) {
        if (!byCategory.has(c.category)) byCategory.set(c.category, []);
        byCategory.get(c.category)!.push(c.cents);
    }
    const out = new Map<string, PatternOneOff>();
    for (const c of costs) {
        const choice = chosen.get(c.id);
        let big = false;
        if (!NEVER_ONE_OFF.includes(c.category) && c.cents >= ONE_OFF_MIN_CENTS) {
            const all = byCategory.get(c.category)!;
            const alike = (x: number) => Math.abs(x - c.cents) <= c.cents * ONE_OFF_ALIKE_SHARE;
            const others = all.filter(alike).length <= ONE_OFF_ALIKE_MAX ? all.filter((x) => !alike(x)) : all;
            big = others.length >= 3 ? c.cents >= ONE_OFF_TIMES_TYPICAL * median(others) : c.cents >= ONE_OFF_ALONE_CENTS;
        }
        // Said "one-off" about something we didn't flag: still a one-off
        if (big || choice === false) {
            out.set(c.id, { costId: c.id, name: c.name, category: c.category, day: c.day, cents: c.cents, counted: choice === true });
        }
    }
    return out;
}

/** Things logged about a month apart for about the same amount: probably a bill logged as a cost */
export function findMonthly(costs: PatternCost[], today: string): SpendingPattern['looksMonthly'] {
    const byName = new Map<string, Map<string, { cents: number; name: string; category: string }>>();
    for (const c of costs) {
        const key = normalizeName(c.name);
        if (!key) continue;
        if (!byName.has(key)) byName.set(key, new Map());
        const days = byName.get(key)!;
        const d = days.get(c.day);
        // Two on one day are one payment
        if (d) d.cents += c.cents;
        else days.set(c.day, { cents: c.cents, name: c.name, category: c.category });
    }
    const out: SpendingPattern['looksMonthly'] = [];
    for (const days of byName.values()) {
        const list = [...days.entries()].map(([day, v]) => ({ day, ...v })).sort((a, b) => (a.day < b.day ? -1 : 1));
        // The latest run of payments about a month apart
        let run = list.length ? [list[list.length - 1]] : [];
        for (let i = list.length - 2; i >= 0; i--) {
            const gap = daysBetween(list[i].day, run[0].day);
            if (gap < MONTHLY_GAP_DAYS[0] || gap > MONTHLY_GAP_DAYS[1]) break;
            run = [list[i], ...run];
        }
        if (run.length < MONTHLY_MIN_TIMES) continue;
        const mid = median(run.map((r) => r.cents));
        if (run.some((r) => Math.abs(r.cents - mid) > mid * MONTHLY_AMOUNT_TOLERANCE)) continue;
        const last = run[run.length - 1];
        // Still going: the next one isn't long overdue
        if (daysBetween(last.day, today) > MONTHLY_GAP_DAYS[1] + 10) continue;
        out.push({ name: last.name, category: last.category, cents: Math.round(mid), lastDay: last.day });
    }
    return out.sort((a, b) => b.cents - a.cents);
}

/** The name that stands out in a set of costs: 3+ times and at least half of them */
function topNameOf(costs: PatternCost[]): string | null {
    const counts = new Map<string, { n: number; spellings: Map<string, number> }>();
    for (const c of costs) {
        const key = normalizeName(c.name);
        if (!key) continue;
        if (!counts.has(key)) counts.set(key, { n: 0, spellings: new Map() });
        const e = counts.get(key)!;
        e.n++;
        e.spellings.set(c.name.trim(), (e.spellings.get(c.name.trim()) ?? 0) + 1);
    }
    let best: { n: number; spellings: Map<string, number> } | null = null;
    for (const e of counts.values()) if (!best || e.n > best.n) best = e;
    if (!best || best.n < 3 || best.n * 2 < costs.length) return null;
    // The way they usually spell it
    return [...best.spellings.entries()].sort((a, b) => b[1] - a[1])[0][0];
}

type Week = {
    start: string;
    /** Weeks before last week (0 = last week) */
    age: number;
    costs: PatternCost[];
    count: number;
    days: number;
    answer: WeekAnswer | undefined;
};

export function spendingPattern(input: PatternInput): SpendingPattern {
    const { today } = input;
    const thisMonday = weekStartOf(today);
    const lastMonday = addDays(thisMonday, -7);
    const firstMonday = (() => {
        const earliest = addDays(thisMonday, -7 * PATTERN_WEEKS);
        const fromHistory = weekStartOf(input.historyFrom);
        return fromHistory > earliest ? fromHistory : earliest;
    })();

    // Only what's in the window, nothing after today
    // Sorted, so sums come out the same whatever order costs arrive in
    const costs = input.costs
        .filter((c) => c.day >= firstMonday && c.day <= today && c.cents > 0)
        .sort((a, b) => (a.day !== b.day ? (a.day < b.day ? -1 : 1) : a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const oneOffs = findOneOffs(costs, input.oneOffChoices);
    const isOneOff = (c: PatternCost) => {
        const o = oneOffs.get(c.id);
        return !!o && !o.counted;
    };
    const everyday = costs.filter((c) => !isOneOff(c));
    const answers = new Map((input.answers ?? []).map((a) => [a.weekStart, a]));

    // Complete weeks, newest first
    const weeks: Week[] = [];
    for (let start = lastMonday, age = 0; start >= firstMonday; start = addDays(start, -7), age++) {
        const end = addDays(start, 6);
        const inWeek = costs.filter((c) => c.day >= start && c.day <= end);
        weeks.push({
            start,
            age,
            costs: inWeek.filter((c) => !isOneOff(c)),
            // Logging habit counts everything they logged, one-offs too
            count: inWeek.length,
            days: new Set(inWeek.map((c) => c.day)).size,
            answer: answers.get(start),
        });
    }

    // 1. Does a week look properly logged, judged against their own habit?
    const logged = weeks.filter((w) => w.count > 0);
    const usualCount = median(logged.map((w) => w.count));
    const usualDays = median(logged.map((w) => w.days));
    const minDays = Math.min(NORMAL_WEEK_MIN_DAYS, Math.max(1, Math.floor(usualDays)));
    const looksLogged = (w: Week) => w.count > 0 && w.days >= minDays && w.count >= NORMAL_WEEK_COUNT_SHARE * usualCount;

    // 2. Categories they log almost every week: a week without one looks light (e.g. no groceries)
    const activeWeeks = weeks.filter(looksLogged);
    const regular: string[] = [];
    if (activeWeeks.length >= REGULAR_CATEGORY_MIN_WEEKS) {
        const seen = new Map<string, number>();
        for (const w of activeWeeks) for (const cat of new Set(w.costs.map((c) => c.category))) seen.set(cat, (seen.get(cat) ?? 0) + 1);
        for (const [cat, n] of seen) if (n >= REGULAR_CATEGORY_SHARE * activeWeeks.length) regular.push(cat);
    }
    const lightReason = (w: Week): NonNullable<SpendingPattern['check']>['reason'] | null => {
        if (w.count === 0) return 'nothing_logged';
        if (!looksLogged(w)) return 'few_days';
        const cats = new Set(w.costs.map((c) => c.category));
        if (regular.some((cat) => !cats.has(cat))) return 'missing_category';
        return null;
    };
    const isNormal = (w: Week) => {
        if (w.answer) return w.answer.answer !== 'missed';
        return lightReason(w) === null;
    };
    const normal = weeks.filter(isNormal);
    const topUp = (w: Week) => (w.answer?.answer === 'added' ? Math.max(0, w.answer.cents ?? 0) : 0);

    // 3. Every-week vs now-and-then categories
    const weeksWith = new Map<string, number>();
    for (const w of normal) for (const cat of new Set(w.costs.map((c) => c.category))) weeksWith.set(cat, (weeksWith.get(cat) ?? 0) + 1);
    // Sorted, so the order costs arrive in never changes the result
    const weeklyCats = new Set<string>();
    for (const [cat, n] of [...weeksWith].sort((a, b) => (a[0] < b[0] ? -1 : 1))) if (normal.length && n >= EVERY_WEEK_SHARE * normal.length) weeklyCats.add(cat);
    const allCats = [...new Set(weeks.flatMap((w) => w.costs.map((c) => c.category)))].sort();
    const nowAndThenCats = allCats.filter((cat) => !weeklyCats.has(cat));

    // 4. The usual week: every-week spending in normal weeks, recent weeks counting more
    const weights = normal.map((w) => Math.pow(WEEK_WEIGHT, w.age));
    const weekTotal = (w: Week) => w.costs.filter((c) => weeklyCats.has(c.category)).reduce((a, c) => a + c.cents, 0) + topUp(w);
    const totals = normal.map(weekTotal);
    let usualWeek: SpendingPattern['usualWeek'] = null;
    if (normal.length >= MIN_NORMAL_WEEKS) {
        const typical = weightedQuantile(totals, weights, 0.5);
        const low = normal.length >= SOLID_NORMAL_WEEKS ? weightedQuantile(totals, weights, 0.25) : Math.min(...totals);
        const high = normal.length >= SOLID_NORMAL_WEEKS ? weightedQuantile(totals, weights, 0.75) : Math.max(...totals);
        usualWeek = { lowCents: Math.round(low), typicalCents: Math.round(typical), highCents: Math.round(high) };
    }

    // 5. Categories
    const categories: PatternCategory[] = [];
    for (const cat of weeklyCats) {
        const amounts = normal.map((w) => w.costs.filter((c) => c.category === cat).reduce((a, c) => a + c.cents, 0));
        const counts = normal.map((w) => w.costs.filter((c) => c.category === cat).length);
        const all = everyday.filter((c) => c.category === cat);
        categories.push({
            category: cat,
            kind: 'weekly',
            weeklyCents: Math.round(weightedQuantile(amounts, weights, 0.5)),
            weeklyHighCents: Math.round(normal.length >= SOLID_NORMAL_WEEKS ? weightedQuantile(amounts, weights, 0.75) : Math.max(...amounts)),
            timesPerWeek: median(counts),
            typicalCents: Math.round(median(all.map((c) => c.cents))),
            everyWeeks: null,
            topName: topNameOf(all),
        });
    }
    // Now-and-then: over every week looked at (a trip still gets logged in a lightly logged week),
    // leaving out weeks they said they missed things in
    const counted = weeks.filter((w) => w.answer?.answer !== 'missed');
    let nowAndThenWeeklyCents = 0;
    for (const cat of nowAndThenCats) {
        const happened = counted.map((w) => w.costs.filter((c) => c.category === cat).reduce((a, c) => a + c.cents, 0)).filter((x) => x > 0);
        if (!happened.length || !counted.length) continue;
        const weekly = happened.reduce((a, b) => a + b, 0) / counted.length;
        nowAndThenWeeklyCents += weekly;
        categories.push({
            category: cat,
            kind: 'now_and_then',
            weeklyCents: Math.round(weekly),
            weeklyHighCents: Math.round(weekly),
            timesPerWeek: 0,
            typicalCents: Math.round(median(happened)),
            everyWeeks: Math.round((counted.length / happened.length) * 10) / 10,
            topName: topNameOf(everyday.filter((c) => c.category === cat)),
        });
    }
    categories.sort((a, b) =>
        a.kind !== b.kind ? (a.kind === 'weekly' ? -1 : 1) : b.weeklyCents - a.weeklyCents || (a.category < b.category ? -1 : 1),
    );

    // 6. Status
    const lastLoggedDay = costs.reduce<string | null>((m, c) => (!m || c.day > m ? c.day : m), null);
    let status: PatternStatus;
    if (normal.length < MIN_NORMAL_WEEKS) status = 'learning';
    else if (!lastLoggedDay || daysBetween(lastLoggedDay, today) >= STALE_DAYS) status = 'stale';
    else status = normal.length >= SOLID_NORMAL_WEEKS ? 'solid' : 'building';

    // 7. Weekday habit: how much of a usual week is spent by each day
    let weekdayShares = new Array(7).fill(1 / 7);
    if (normal.length >= WEEKDAY_MIN_WEEKS) {
        const byDay = new Array(7).fill(0);
        normal.forEach((w, i) => {
            for (const c of w.costs) if (weeklyCats.has(c.category)) byDay[weekdayOf(c.day)] += c.cents * weights[i];
        });
        const sum = byDay.reduce((a, b) => a + b, 0);
        const own = normal.length / (normal.length + WEEKDAY_PRIOR_WEEKS);
        if (sum > 0) weekdayShares = byDay.map((v) => own * (v / sum) + (1 - own) / 7);
    }

    // 8. This week so far
    const todayIdx = weekdayOf(today);
    const shareByToday = weekdayShares.slice(0, todayIdx + 1).reduce((a, b) => a + b, 0);
    const thisWeekCosts = costs.filter((c) => c.day >= thisMonday && c.day <= today);
    const thisEveryday = thisWeekCosts.filter((c) => !isOneOff(c));
    // Anything new this week counts with the everyday spending: better to say so than hide it
    const nowAndThenSet = new Set(nowAndThenCats);
    const learning = status === 'learning';
    const isNowAndThenCost = (c: PatternCost) => !learning && nowAndThenSet.has(c.category);
    const spentCents = thisEveryday.filter((c) => !isNowAndThenCost(c)).reduce((a, c) => a + c.cents, 0);
    const nowAndThenCents = thisEveryday.filter(isNowAndThenCost).reduce((a, c) => a + c.cents, 0);
    let expectedByToday: SpendingPattern['thisWeek']['expectedByToday'] = null;
    let pace: SpendingPattern['thisWeek']['pace'] = null;
    const above: SpendingPattern['thisWeek']['above'] = [];
    // A stale pattern has nothing to say about this week: they haven't logged in weeks
    if (usualWeek && (status === 'building' || status === 'solid')) {
        expectedByToday = { lowCents: Math.round(usualWeek.lowCents * shareByToday), highCents: Math.round(usualWeek.highCents * shareByToday) };
        const margin = (cents: number) => Math.max(PACE_MARGIN_CENTS, cents * PACE_MARGIN_SHARE);
        if (spentCents > expectedByToday.highCents + margin(expectedByToday.highCents)) pace = 'faster';
        else if (todayIdx >= QUIETER_FROM_DAY && spentCents < expectedByToday.lowCents - margin(expectedByToday.lowCents)) pace = 'quieter';
        else if (todayIdx === 0 && spentCents === 0) pace = null;
        else pace = 'on_track';
        for (const cat of categories.filter((c) => c.kind === 'weekly')) {
            const spent = thisEveryday.filter((c) => c.category === cat.category).reduce((a, c) => a + c.cents, 0);
            if (spent - cat.weeklyHighCents >= ABOVE_MIN_CENTS && spent >= ABOVE_TIMES * cat.weeklyHighCents) {
                above.push({ category: cat.category, spentCents: spent, usualCents: cat.weeklyCents });
            }
        }
        above.sort((a, b) => b.spentCents - b.usualCents - (a.spentCents - a.usualCents) || (a.category < b.category ? -1 : 1));
        above.splice(2);
    }

    // 9. Ask about last week, once, if it looked light and they haven't said
    let check: SpendingPattern['check'] = null;
    const last = weeks[0];
    if (last && !last.answer && status !== 'stale' && normal.length >= MIN_NORMAL_WEEKS) {
        const reason = lightReason(last);
        if (reason) {
            const cats = new Set(last.costs.map((c) => c.category));
            check = { weekStart: last.start, reason, category: reason === 'missing_category' ? regular.find((cat) => !cats.has(cat)) ?? null : null };
        }
    }

    // 10. What goals plan with
    let planning: SpendingPattern['planning'];
    if (usualWeek && !learning) {
        planning = { perDayCents: (usualWeek.highCents + nowAndThenWeeklyCents) / 7, rough: false };
    } else {
        // Not enough normal weeks yet: a daily average of everything so far, marked rough
        const before = everyday.filter((c) => c.day < today && c.day >= input.historyFrom);
        const days = Math.max(MIN_DIVISOR_DAYS, daysBetween(input.historyFrom > firstMonday ? input.historyFrom : firstMonday, today));
        planning = { perDayCents: before.reduce((a, c) => a + c.cents, 0) / days, rough: true };
    }

    return {
        status,
        normalWeeks: normal.length,
        weeksLooked: weeks.length,
        lastLoggedDay,
        usualWeek,
        nowAndThenWeeklyCents: Math.round(nowAndThenWeeklyCents),
        categories,
        oneOffs: [...oneOffs.values()].sort((a, b) => (a.day !== b.day ? (a.day < b.day ? 1 : -1) : a.costId < b.costId ? -1 : 1)),
        thisWeek: {
            from: thisMonday,
            to: addDays(thisMonday, 6),
            spentCents,
            expectedByToday,
            pace,
            above,
            oneOffs: thisWeekCosts.filter(isOneOff).map((c) => ({ costId: c.id, name: c.name, cents: c.cents })),
            nowAndThenCents,
        },
        check,
        looksMonthly: findMonthly(costs, today),
        planning,
        weekdayShares,
    };
}
