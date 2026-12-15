import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { DateTime } from 'luxon';

import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { User } from 'src/modules/users/user/users.model';
import { Billing } from 'src/modules/billing/billing.model';
import { BillingFrequency } from 'src/modules/billing/billing.interface';
import { Income, IncomeStatus } from 'src/modules/income/income.model';
import { Pay } from 'src/modules/income/pay.model';
import { addDays, dateToDayKey, dayKeyToDate, paydaysBetween, todayKey as payTodayKey } from 'src/modules/income/pay-schedule';

/** Income not received yet, per day: still to come (day ahead) or not confirmed (day has passed) */
type LiveIncome = Map<string, { toComeCents: number; notConfirmedCents: number }>;

type RangeKey = '7d' | '14d' | '30d';

type Row = {
  dayKey: string;
  costCents: number;
  manualCents: number;
  estimateCents: number;
  netCents: number;
};

@Injectable()
export class UserAnalyticsService {
  constructor(
    @InjectModel(UserAnalytics.name) private readonly analyticsModel: Model<UserAnalytics>,
    @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
    @InjectModel(User.name) private readonly userModel: Model<User>,
    @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
    @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
    @InjectModel(Pay.name) private readonly payModel: Model<Pay>,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) { }

  /**
   * Income that hasn't been received yet, by day, between two day keys:
   * paydays waiting to be confirmed and one-off money dated ahead (stored, status pending),
   * plus paydays worked out from each pay's schedule that haven't been made yet.
   * "Didn't get paid" ones are left out.
   */
  private async liveIncome(userId: any, from: string, to: string): Promise<LiveIncome> {
    const me = new Types.ObjectId(String(userId));
    const today = payTodayKey();
    const out: LiveIncome = new Map();
    const add = (day: string, cents: number) => {
      const cur = out.get(day) ?? { toComeCents: 0, notConfirmedCents: 0 };
      if (day > today) cur.toComeCents += cents;
      else cur.notConfirmedCents += cents;
      out.set(day, cur);
    };
    const [pending, pays] = await Promise.all([
      this.incomeModel
        .find({ addedBy: me, status: IncomeStatus.pending, date: { $gte: dayKeyToDate(from), $lt: dayKeyToDate(addDays(to, 1)) } })
        .select({ date: 1, amountCents: 1 })
        .lean(),
      this.payModel.find({ user: me }).lean(),
    ]);
    for (const i of pending) add(dateToDayKey(i.date), i.amountCents);
    for (const p of pays) {
      const start = addDays(p.generatedThrough, 1);
      for (const d of paydaysBetween(p, start > from ? start : from, to)) add(d, p.amountCents);
    }
    return out;
  }

  /** Paydays and one-off money whose day has come but nobody has confirmed (any date) */
  private async toConfirmTotals(userId: any) {
    const me = new Types.ObjectId(String(userId));
    const today = payTodayKey();
    const [pending, pays] = await Promise.all([
      this.incomeModel
        .find({ addedBy: me, status: IncomeStatus.pending, date: { $lt: dayKeyToDate(addDays(today, 1)) } })
        .select({ amountCents: 1 })
        .lean(),
      this.payModel.find({ user: me, generatedThrough: { $lt: today } }).lean(),
    ]);
    let count = pending.length;
    let cents = pending.reduce((s, i) => s + i.amountCents, 0);
    for (const p of pays) {
      const days = paydaysBetween(p, addDays(p.generatedThrough, 1), today);
      count += days.length;
      cents += days.length * p.amountCents;
    }
    return { count, amount: this.toDollars(cents) };
  }

  /** Income per pay (one-off money together) for a run of days: received and not received yet */
  private async incomeByPay(userId: any, keys: string[]) {
    if (!keys.length) return [];
    const me = new Types.ObjectId(String(userId));
    const from = keys[0];
    const to = keys[keys.length - 1];
    const range = { $gte: dayKeyToDate(from), $lt: dayKeyToDate(addDays(to, 1)) };
    const [rows, pays] = await Promise.all([
      this.incomeModel
        .find({ addedBy: me, date: range, status: { $ne: IncomeStatus.ignored } })
        .select({ pay: 1, status: 1, amountCents: 1 })
        .lean(),
      this.payModel.find({ user: me }).lean(),
    ]);
    const by = new Map<string, { pay: string | null; name: string; receivedCents: number; expectedCents: number }>();
    const slot = (payId: string | null, name: string) => {
      const key = payId ?? 'one-off';
      if (!by.has(key)) by.set(key, { pay: payId, name, receivedCents: 0, expectedCents: 0 });
      return by.get(key)!;
    };
    const payName = new Map(pays.map((p) => [String(p._id), p.name]));
    for (const r of rows) {
      const id = r.pay ? String(r.pay) : null;
      const s = slot(id && payName.has(id) ? id : null, id && payName.has(id) ? payName.get(id)! : 'One-off money');
      if (r.status === IncomeStatus.pending) s.expectedCents += r.amountCents;
      else s.receivedCents += r.amountCents;
    }
    for (const p of pays) {
      const start = addDays(p.generatedThrough, 1);
      const days = paydaysBetween(p, start > from ? start : from, to);
      if (days.length) slot(String(p._id), p.name).expectedCents += days.length * p.amountCents;
    }
    return [...by.values()]
      .filter((r) => r.receivedCents + r.expectedCents > 0)
      .sort((a, b) => b.receivedCents + b.expectedCents - (a.receivedCents + a.expectedCents))
      .map((r) => ({
        pay: r.pay,
        name: r.name,
        received: this.toDollars(r.receivedCents),
        notReceived: this.toDollars(r.expectedCents),
        total: this.toDollars(r.receivedCents + r.expectedCents),
      }));
  }

  async getPeriodDashboard(
    user: IUser,
    range: RangeKey = '7d',
    anchor?: string,
  ) {
    const tz = 'Australia/Melbourne';

    const endDayKey = anchor ?? this.todayKey(tz);

    // ✅ calendar-aligned periods
    const { currentKeys, prevKeys } = this.getCalendarPeriodKeys(range, endDayKey, tz);

    // ✅ keep trends rolling 30d (optional, but nice UX)
    const trendKeys = this.getLastNDays(endDayKey, 30, tz);
    const prevTrendAnchor = this.shiftDayKey(endDayKey, -30, tz);
    const prevTrendKeys = this.getLastNDays(prevTrendAnchor, 30, tz);

    // ONE query for everything
    const allKeys = Array.from(new Set([...currentKeys, ...prevKeys, ...trendKeys, ...prevTrendKeys]));
    // Spending comes from this house's rows, income from the person's own rows (house: null)
    const docs = await this.analyticsModel
      .find({
        user: user._id,
        house: { $in: [user.house ?? null, null] },
        dayKey: { $in: allKeys },
      })
      .lean();

    const byDayKey = this.mergeDayDocs(docs as any[]);

    // Income not received yet comes from pays and waiting paydays, not from the stored totals
    const sortedKeys = [...allKeys].sort();
    const live = await this.liveIncome(user._id, sortedKeys[0], sortedKeys[sortedKeys.length - 1]);

    const buildRowsAndTotals = (keys: string[]) => {
      let totalCost = 0;
      let totalManual = 0;
      let totalEstimate = 0;
      let totalToCome = 0;
      let totalNotConfirmed = 0;

      const rows: Row[] = keys.map((dayKey) => {
        const d = byDayKey.get(dayKey);

        const costCents = Number(d?.totals?.cost?.amountCents) || 0;

        const incomeBySource = d?.incomeBySource ?? {};
        const manualCents = Number(incomeBySource?.manual) || 0;
        const l = live.get(dayKey);
        const toComeCents = l?.toComeCents ?? 0;
        const notConfirmedCents = l?.notConfirmedCents ?? 0;
        // "estimate" = not received yet (still to come + not confirmed), as older app versions read it
        const estimateCents = toComeCents + notConfirmedCents;

        const netCents = manualCents + estimateCents - costCents;

        totalCost += costCents;
        totalManual += manualCents;
        totalEstimate += estimateCents;
        totalToCome += toComeCents;
        totalNotConfirmed += notConfirmedCents;

        return { dayKey, costCents, manualCents, estimateCents, netCents };
      });

      return {
        rows,
        totals: {
          costCents: totalCost,
          manualCents: totalManual,
          estimateCents: totalEstimate,
          toComeCents: totalToCome,
          notConfirmedCents: totalNotConfirmed,
          netConfirmedCents: totalManual - totalCost,
          netProjectedCents: totalManual + totalEstimate - totalCost,
        },
      };
    };

    const pct = (delta: number, base: number) => {
      if (base === 0) return null;
      return Number(((delta / base) * 100).toFixed(1));
    };

    const toSummary = (t: any) => ({
      cost: this.toDollars(t.costCents),
      income: {
        manual: this.toDollars(t.manualCents),
        estimate: this.toDollars(t.estimateCents),
        toCome: this.toDollars(t.toComeCents),
        notConfirmed: this.toDollars(t.notConfirmedCents),
      },
      netConfirmed: this.toDollars(t.netConfirmedCents),
      netProjected: this.toDollars(t.netProjectedCents),
    });

    // ---------- CORE PERIOD ----------
    const cur = buildRowsAndTotals(currentKeys);
    const prev = buildRowsAndTotals(prevKeys);

    const curSummary = toSummary(cur.totals);
    const prevSummary = toSummary(prev.totals);

    const delta = {
      cost: curSummary.cost - prevSummary.cost,
      manual: curSummary.income.manual - prevSummary.income.manual,
      estimate: curSummary.income.estimate - prevSummary.income.estimate,
      netConfirmed: curSummary.netConfirmed - prevSummary.netConfirmed,
      netProjected: curSummary.netProjected - prevSummary.netProjected,
    };

    const comparison = {
      prev: prevSummary,
      delta,
      deltaPct: {
        cost: pct(delta.cost, prevSummary.cost),
        manual: pct(delta.manual, prevSummary.income.manual),
        estimate: pct(delta.estimate, prevSummary.income.estimate),
        netConfirmed: pct(delta.netConfirmed, prevSummary.netConfirmed),
        netProjected: pct(delta.netProjected, prevSummary.netProjected),
      },
    };

    // ---------- CATEGORY PIE (current period) ----------
    const currentCategoryCents = this.sumCategoryCentsForKeys(byDayKey, currentKeys);
    const prevCategoryCents = this.sumCategoryCentsForKeys(byDayKey, prevKeys);

    const pie = this.buildCostCategoryPie(currentCategoryCents, cur.totals.costCents);

    const categoryInsights = this.buildCategoryInsights({
      currentCategoryCents,
      prevCategoryCents,
      curTotalCostCents: cur.totals.costCents,
    });

    // ---------- INCOME TYPE PIES (current period): TFN / ABN / Cash, one breakdown per source ----------
    // Manual and estimate are never summed together here — an estimated shift and the
    // paycheck that later settles it are two separate real-world events, so merging them
    // into one number would double-count the same money. Each source gets its own pie.
    const buildTypeBreakdown = (sourceFilter: 'manual' | 'estimate') => {
      const currentTypeCents = this.sumIncomeTypeCentsForKeys(byDayKey, currentKeys, sourceFilter);
      const prevTypeCents = this.sumIncomeTypeCentsForKeys(byDayKey, prevKeys, sourceFilter);
      const curTotalTypeCents = Object.values(currentTypeCents).reduce((s, n) => s + n, 0);

      return {
        pie: this.buildIncomeTypePie(currentTypeCents, curTotalTypeCents),
        insights: this.buildIncomeTypeInsights({
          currentTypeCents,
          prevTypeCents,
          curTotalIncomeCents: curTotalTypeCents,
        }),
      };
    };

    const manualTypeBreakdown = buildTypeBreakdown('manual');
    const estimateTypeBreakdown = buildTypeBreakdown('estimate');

    // ---------- COST TRENDS 30D (rolling) ----------
    const trend = buildRowsAndTotals(trendKeys);
    const costTrends = this.buildCostTrends(trendKeys, trend.rows);

    // ---------- HOUSE HEALTH ----------
    const prevTrend = buildRowsAndTotals(prevTrendKeys);
    const houseHealth = this.buildHouseHealthMeter({
      trend,
      prevTrend,
    });

    // ---------- EXISTING INSIGHTS ----------
    const insights = this.buildInsights({
      range,
      summary: curSummary,
      breakdown: pie,
      comparison,
    });

    // ---------- INCOME ----------
    const incomeMetrics = this.buildIncomeMetrics({
      range,
      curRows: cur.rows,
      totals: cur.totals,
    });

    const incomeTrends30d = this.buildIncomeTrends(trendKeys, trend.rows);

    const incomeAlerts = this.buildIncomeAlerts({
      range,
      incomeMetrics,
    });

    const [smartAlerts, billingSavingsPlanner, incomeByPay, incomeToConfirm] = await Promise.all([
      this.buildSmartAlerts(user, { range, categoryInsights, incomeMetrics }),
      this.buildBillingSavingsPlanner(user, endDayKey),
      this.incomeByPay(user._id, currentKeys),
      this.toConfirmTotals(user._id),
    ]);

    // about how much a day, received or not, over the period
    const incomePerDay = currentKeys.length
      ? this.toDollars(Math.round((cur.totals.manualCents + cur.totals.estimateCents) / currentKeys.length))
      : 0;

    return {
      range,
      start: currentKeys[0],
      end: currentKeys[currentKeys.length - 1],

      labels: cur.rows.map((r) => r.dayKey),

      series: {
        cost: cur.rows.map((r) => this.toDollars(r.costCents)),
        income: {
          manual: cur.rows.map((r) => this.toDollars(r.manualCents)),
          estimate: cur.rows.map((r) => this.toDollars(r.estimateCents)),
          toCome: cur.rows.map((r) => this.toDollars(live.get(r.dayKey)?.toComeCents ?? 0)),
          notConfirmed: cur.rows.map((r) => this.toDollars(live.get(r.dayKey)?.notConfirmedCents ?? 0)),
        },
        net: cur.rows.map((r) => this.toDollars(r.netCents)),
      },

      summary: curSummary,
      incomePerDay,
      incomeByPay,
      incomeToConfirm,

      breakdown: {
        costByCategory: pie,
        incomeByType: {
          manual: manualTypeBreakdown.pie,
          estimate: estimateTypeBreakdown.pie,
        },
      },

      comparison,
      insights,

      categoryInsights,
      costTrends,
      houseHealth,
      smartAlerts,

      incomeMetrics,
      incomeTrends30d,
      incomeAlerts,
      incomeTypeInsights: {
        manual: manualTypeBreakdown.insights,
        estimate: estimateTypeBreakdown.insights,
      },

      billingSavingsPlanner,
    };
  }

  // =========================
  // ✅ Calendar Period Keys
  // =========================
  private getCalendarPeriodKeys(range: RangeKey, anchorKey: string, tz: string) {
    if (range === '7d') {
      const currentKeys = this.getWeekKeys(anchorKey, tz);
      const prevAnchor = this.shiftDayKey(currentKeys[0], -1, tz); // day before current period start
      const prevKeys = this.getWeekKeys(prevAnchor, tz);
      return { currentKeys, prevKeys };
    }

    if (range === '14d') {
      const currentKeys = this.getFortnightKeys(anchorKey, tz);
      const prevAnchor = this.shiftDayKey(currentKeys[0], -1, tz);
      const prevKeys = this.getFortnightKeys(prevAnchor, tz);
      return { currentKeys, prevKeys };
    }

    // '30d' treated as calendar month
    const currentKeys = this.getMonthKeys(anchorKey, tz);
    const prevAnchor = this.shiftDayKey(currentKeys[0], -1, tz); // last day of previous month
    const prevKeys = this.getMonthKeys(prevAnchor, tz);
    return { currentKeys, prevKeys };
  }

  private toDayKey(dt: DateTime) {
    return dt.toFormat('yyyy-LL-dd'); // YYYY-MM-DD
  }

  private parseDayKey(dayKey: string, tz: string) {
    return DateTime.fromFormat(dayKey, 'yyyy-LL-dd', { zone: tz }).startOf('day');
  }

  private listDayKeys(start: DateTime, end: DateTime) {
    const keys: string[] = [];
    let cur = start.startOf('day');
    const last = end.startOf('day');
    while (cur <= last) {
      keys.push(this.toDayKey(cur));
      cur = cur.plus({ days: 1 });
    }
    return keys;
  }

  // Calendar week (Mon..Sun in Luxon default week settings)
  private getWeekKeys(anchorKey: string, tz: string) {
    const anchor = this.parseDayKey(anchorKey, tz);
    const start = anchor.startOf('week');
    const end = anchor.endOf('week').startOf('day');
    return this.listDayKeys(start, end);
  }

  // Calendar fortnight = 2 full weeks ending at the week containing anchor
  private getFortnightKeys(anchorKey: string, tz: string) {
    const anchor = this.parseDayKey(anchorKey, tz);
    const end = anchor.endOf('week').startOf('day');
    const start = end.minus({ days: 13 }).startOf('day'); // 14 days inclusive
    return this.listDayKeys(start, end);
  }

  // Calendar month (1st..last day)
  private getMonthKeys(anchorKey: string, tz: string) {
    const anchor = this.parseDayKey(anchorKey, tz);
    const start = anchor.startOf('month');
    const end = anchor.endOf('month').startOf('day');
    return this.listDayKeys(start, end);
  }

  // -------------------- Income metrics --------------------
  private buildIncomeMetrics(args: {
    range: RangeKey;
    curRows: Row[];
    totals: {
      costCents: number;
      manualCents: number;
      estimateCents: number;
      netConfirmedCents: number;
      netProjectedCents: number;
    };
  }) {
    const { totals, curRows } = args;

    const costCents = totals.costCents || 0;
    const manualCents = totals.manualCents || 0;
    const estimateCents = totals.estimateCents || 0;

    const confirmedCoveragePct =
      costCents === 0 ? null : Number(((manualCents / costCents) * 100).toFixed(1));

    const projectedCoveragePct =
      costCents === 0 ? null : Number((((manualCents + estimateCents) / costCents) * 100).toFixed(1));

    const confirmedRatioPct =
      manualCents + estimateCents === 0
        ? null
        : Number(((manualCents / (manualCents + estimateCents)) * 100).toFixed(1));

    const missingManualDays = curRows.reduce((acc, r) => {
      const missing = r.manualCents === 0 && (r.estimateCents > 0 || r.costCents > 0);
      return acc + (missing ? 1 : 0);
    }, 0);

    return {
      coverage: {
        confirmedPct: confirmedCoveragePct,
        projectedPct: projectedCoveragePct,
      },
      reliability: {
        confirmedRatioPct,
      },
      missingManualDays,
      totals: {
        cost: this.toDollars(costCents),
        manualIncome: this.toDollars(manualCents),
        estimateIncome: this.toDollars(estimateCents),
      },
    };
  }

  private buildIncomeTrends(dayKeys: string[], rows: Row[]) {
    const manual = rows.map((r) => r.manualCents);
    const estimate = rows.map((r) => r.estimateCents);
    const total = rows.map((r) => r.manualCents + r.estimateCents);

    const sumTotal = total.reduce((a, b) => a + b, 0);
    const dailyAvgTotalCents = dayKeys.length ? Math.round(sumTotal / dayKeys.length) : 0;

    let bestIdx = 0;
    let worstIdx = 0;

    for (let i = 1; i < total.length; i++) {
      if (total[i] > total[bestIdx]) bestIdx = i;
      if (total[i] < total[worstIdx]) worstIdx = i;
    }

    const zeroManualDays = manual.reduce((acc, v) => acc + (v === 0 ? 1 : 0), 0);

    return {
      range: '30d' as const,
      labels: dayKeys,
      series: {
        manual: manual.map((c) => this.toDollars(c)),
        estimate: estimate.map((c) => this.toDollars(c)),
        total: total.map((c) => this.toDollars(c)),
      },
      stats: {
        dailyAverageTotal: this.toDollars(dailyAvgTotalCents),
        bestIncomeDay: {
          dayKey: dayKeys[bestIdx],
          amount: this.toDollars(total[bestIdx] ?? 0),
        },
        worstIncomeDay: {
          dayKey: dayKeys[worstIdx],
          amount: this.toDollars(total[worstIdx] ?? 0),
        },
        zeroManualDays,
      },
    };
  }

  private buildIncomeAlerts(args: {
    range: RangeKey;
    incomeMetrics: {
      coverage: { confirmedPct: number | null; projectedPct: number | null };
      reliability: { confirmedRatioPct: number | null };
      missingManualDays: number;
    };
  }) {
    const { range, incomeMetrics } = args;

    const out: Array<{ title: string; detail?: string; severity: 'good' | 'warn' | 'bad' }> = [];

    const rel = incomeMetrics.reliability.confirmedRatioPct;

    if (rel !== null && rel < 40) {
      out.push({
        title: 'Income is mostly unconfirmed',
        detail: `Only ${rel}% of your income is manual. The rest is estimated (last ${range}).`,
        severity: 'warn',
      });
    }

    if (incomeMetrics.missingManualDays >= 3) {
      out.push({
        title: 'Missing manual income logs',
        detail: `You logged 0 manual income on ${incomeMetrics.missingManualDays} day(s) in the last ${range}.`,
        severity: 'warn',
      });
    }

    const cov = incomeMetrics.coverage.confirmedPct;
    if (cov !== null && cov < 80) {
      out.push({
        title: 'Costs not covered by confirmed income',
        detail: `Confirmed income covered only ${cov}% of costs in the last ${range}.`,
        severity: cov < 50 ? 'bad' : 'warn',
      });
    }

    if (!out.length) {
      out.push({
        title: 'Income tracking looks healthy',
        detail: `No major income issues detected in the last ${range}.`,
        severity: 'good',
      });
    }

    return out;
  }

  // -------------------- Category sums --------------------
  private sumCategoryCentsForKeys(byDayKey: Map<string, any>, keys: string[]) {
    const out: Record<string, number> = {};

    for (const dayKey of keys) {
      const d = byDayKey.get(dayKey);
      if (!d) continue;

      const byCat = d?.costByCategory ?? {};
      const entries = byCat instanceof Map ? Array.from(byCat.entries()) : Object.entries(byCat);

      for (const [rawKey, rawVal] of entries) {
        const key = (String(rawKey || 'Uncategorized')).trim() || 'Uncategorized';
        const cents = Number(rawVal) || 0;
        if (cents === 0) continue;
        out[key] = (out[key] ?? 0) + cents;
      }
    }

    return out;
  }

  private buildCategoryInsights(args: {
    currentCategoryCents: Record<string, number>;
    prevCategoryCents: Record<string, number>;
    curTotalCostCents: number;
  }) {
    const { currentCategoryCents, prevCategoryCents, curTotalCostCents } = args;

    const curRows = Object.entries(currentCategoryCents)
      .map(([category, cents]) => ({ category, cents: Number(cents) || 0 }))
      .filter((x) => x.cents > 0)
      .sort((a, b) => b.cents - a.cents);

    const top3 = curRows.slice(0, 3).map((r) => {
      const prevCents = Number(prevCategoryCents[r.category] ?? 0);
      const deltaCents = r.cents - prevCents;
      const deltaPct = prevCents === 0 ? null : Number(((deltaCents / prevCents) * 100).toFixed(1));
      const currentSharePct =
        curTotalCostCents > 0 ? Number(((r.cents / curTotalCostCents) * 100).toFixed(1)) : 0;

      return {
        category: r.category,
        current: this.toDollars(r.cents),
        previous: this.toDollars(prevCents),
        delta: this.toDollars(deltaCents),
        deltaPct,
        currentSharePct,
      };
    });

    let headline: string | null = null;
    const worst = top3
      .filter((x) => x.deltaPct !== null)
      .sort((a, b) => (b.deltaPct ?? -Infinity) - (a.deltaPct ?? -Infinity))[0];

    if (worst && (worst.deltaPct ?? 0) >= 10) {
      headline = `You overspent on ${worst.category} by ${worst.deltaPct}%.`;
    }

    return { top3, headline };
  }

  // -------------------- Income type sums --------------------
  private sumIncomeTypeCentsForKeys(byDayKey: Map<string, any>, keys: string[], sourceFilter: 'manual' | 'estimate') {
    const out: Record<string, number> = {};

    for (const dayKey of keys) {
      const d = byDayKey.get(dayKey);
      if (!d) continue;

      const byTypeSource = d?.incomeByTypeSource ?? {};
      const entries = byTypeSource instanceof Map ? Array.from(byTypeSource.entries()) : Object.entries(byTypeSource);

      for (const [rawKey, rawVal] of entries) {
        const [rawType, rawSource] = String(rawKey).split(':');
        if (rawSource !== sourceFilter) continue;

        const key = (rawType || 'tfn').trim() || 'tfn';
        const cents = Number(rawVal) || 0;
        if (cents === 0) continue;
        out[key] = (out[key] ?? 0) + cents;
      }
    }

    return out;
  }

  private buildIncomeTypePie(typeCents: Record<string, number>, totalIncomeCents: number) {
    const rows = Object.entries(typeCents)
      .map(([incomeType, cents]) => ({
        incomeType,
        cents: Number(cents) || 0,
      }))
      .filter((x) => x.cents > 0)
      .sort((a, b) => b.cents - a.cents);

    return rows.map((r) => ({
      incomeType: r.incomeType,
      amount: this.toDollars(r.cents),
      percent:
        totalIncomeCents > 0
          ? Number(((r.cents / totalIncomeCents) * 100).toFixed(1))
          : 0,
    }));
  }

  private buildIncomeTypeInsights(args: {
    currentTypeCents: Record<string, number>;
    prevTypeCents: Record<string, number>;
    curTotalIncomeCents: number;
  }) {
    const { currentTypeCents, prevTypeCents, curTotalIncomeCents } = args;

    const curRows = Object.entries(currentTypeCents)
      .map(([incomeType, cents]) => ({ incomeType, cents: Number(cents) || 0 }))
      .filter((x) => x.cents > 0)
      .sort((a, b) => b.cents - a.cents);

    const top3 = curRows.slice(0, 3).map((r) => {
      const prevCents = Number(prevTypeCents[r.incomeType] ?? 0);
      const deltaCents = r.cents - prevCents;
      const deltaPct = prevCents === 0 ? null : Number(((deltaCents / prevCents) * 100).toFixed(1));
      const currentSharePct =
        curTotalIncomeCents > 0 ? Number(((r.cents / curTotalIncomeCents) * 100).toFixed(1)) : 0;

      return {
        incomeType: r.incomeType,
        current: this.toDollars(r.cents),
        previous: this.toDollars(prevCents),
        delta: this.toDollars(deltaCents),
        deltaPct,
        currentSharePct,
      };
    });

    let headline: string | null = null;
    const biggestMove = top3
      .filter((x) => x.deltaPct !== null)
      .sort((a, b) => Math.abs(b.deltaPct ?? 0) - Math.abs(a.deltaPct ?? 0))[0];

    if (biggestMove && Math.abs(biggestMove.deltaPct ?? 0) >= 10) {
      const direction = (biggestMove.deltaPct ?? 0) >= 0 ? 'grew' : 'shrank';
      headline = `Your ${biggestMove.incomeType.toUpperCase()} income share ${direction} ${Math.abs(biggestMove.deltaPct ?? 0)}% this period.`;
    }

    return { top3, headline };
  }

  // -------------------- Cost trends (rolling 30d) --------------------
  private buildCostTrends(dayKeys: string[], rows: Row[]) {
    const costs = rows.map((r) => r.costCents);

    const total = costs.reduce((a, b) => a + b, 0);
    const dailyAvgCents = dayKeys.length ? Math.round(total / dayKeys.length) : 0;

    let maxIdx = 0;
    let minIdx = 0;

    for (let i = 1; i < costs.length; i++) {
      if (costs[i] > costs[maxIdx]) maxIdx = i;
      if (costs[i] < costs[minIdx]) minIdx = i;
    }

    return {
      range: '30d' as const,
      labels: dayKeys,
      series: {
        cost: rows.map((r) => this.toDollars(r.costCents)),
      },
      stats: {
        dailyAverage: this.toDollars(dailyAvgCents),
        mostExpensiveDay: {
          dayKey: dayKeys[maxIdx],
          amount: this.toDollars(costs[maxIdx] ?? 0),
        },
        cheapestDay: {
          dayKey: dayKeys[minIdx],
          amount: this.toDollars(costs[minIdx] ?? 0),
        },
      },
    };
  }

  async getDashboardBalances(user: IUser) {
    const me = new Types.ObjectId(user._id);
    const house = new Types.ObjectId((user as any).house);

    const rows = await this.balanceModel
      .find({
        house,
        $or: [{ from: me }, { to: me }],
      })
      .select({ from: 1, to: 1, amountCents: 1 })
      .lean();

    const iOweMap = new Map<string, number>();
    const owedToMeMap = new Map<string, number>();

    for (const r of rows) {
      const from = new Types.ObjectId(r.from as any).toString();
      const to = new Types.ObjectId(r.to as any).toString();
      const cents = Number(r.amountCents ?? 0);

      if (!Number.isFinite(cents) || cents <= 0) continue;

      if (from === me.toString()) iOweMap.set(to, (iOweMap.get(to) ?? 0) + cents);
      else if (to === me.toString()) owedToMeMap.set(from, (owedToMeMap.get(from) ?? 0) + cents);
    }

    const userIds = new Set<string>([...iOweMap.keys(), ...owedToMeMap.keys()]);
    const users = await this.userModel
      .find({ _id: { $in: Array.from(userIds) } })
      .select({ name: 1, email: 1 })
      .lean();

    const userMap = new Map(users.map((u) => [u._id.toString(), u]));

    const toList = (m: Map<string, number>) =>
      Array.from(m.entries())
        .map(([userId, amountCents]) => {
          const u = userMap.get(userId);
          return {
            userId,
            name: u?.name ?? 'Unknown',
            email: u?.email ?? '',
            amountCents,
            amount: this.toDollars(amountCents),
          };
        })
        .sort((a, b) => b.amountCents - a.amountCents);

    const iOwe = toList(iOweMap);
    const owedToYou = toList(owedToMeMap);

    const sumCents = (arr: { amountCents: number }[]) => arr.reduce((acc, x) => acc + (x.amountCents ?? 0), 0);

    const iOweCents = sumCents(iOwe);
    const owedToMeCents = sumCents(owedToYou);

    return {
      totals: {
        youOwe: this.toDollars(iOweCents),
        owedToYou: this.toDollars(owedToMeCents),
        net: this.toDollars(owedToMeCents - iOweCents),
      },
      youOwe: iOwe,
      owedToYou,
    };
  }

  private buildHouseHealthMeter(args: { trend: any; prevTrend: any }) {
    const { trend, prevTrend } = args;

    const curAvg = trend.rows.length ? trend.totals.costCents / trend.rows.length : 0;
    const prevAvg = prevTrend.rows.length ? prevTrend.totals.costCents / prevTrend.rows.length : 0;

    const ratio = prevAvg === 0 ? 0 : (curAvg - prevAvg) / prevAvg;
    const clamped = Math.max(-0.2, Math.min(0.2, ratio));
    const score = Math.round(50 - clamped * 250);
    const safeScore = Math.max(0, Math.min(100, score));

    let status: 'stable' | 'overspending' | 'improving' = 'stable';
    let color: 'blue' | 'red' | 'green' = 'blue';

    if (prevAvg > 0 && curAvg > prevAvg * 1.1) {
      status = 'overspending';
      color = 'red';
    } else if (prevAvg > 0 && curAvg < prevAvg * 0.9) {
      status = 'improving';
      color = 'green';
    }

    return {
      range: '30d' as const,
      status,
      color,
      score: safeScore,
      metrics: {
        avgDailyCost: this.toDollars(Math.round(curAvg)),
        prevAvgDailyCost: this.toDollars(Math.round(prevAvg)),
        changePct: prevAvg === 0 ? null : Number((ratio * 100).toFixed(1)),
      },
    };
  }

  private async buildSmartAlerts(
    user: IUser,
    ctx: {
      range: RangeKey;
      categoryInsights?: { top3?: any[]; headline?: string | null };
      incomeMetrics?: {
        coverage?: { confirmedPct?: number | null; projectedPct?: number | null };
        reliability?: { confirmedRatioPct?: number | null };
        missingManualDays?: number;
      };
      comparison?: {
        deltaPct?: {
          cost?: number | null;
          manual?: number | null;
          estimate?: number | null;
          netConfirmed?: number | null;
          netProjected?: number | null;
        };
      };
    },
  ) {
    const alerts: Array<{
      title: string;
      detail?: string;
      severity: 'good' | 'warn' | 'bad';
      kind: 'spend' | 'balance' | 'income';
    }> = [];

    const range = ctx?.range ?? '7d';

    const rel = ctx?.incomeMetrics?.reliability?.confirmedRatioPct ?? null;
    if (rel !== null && rel < 30) {
      alerts.push({
        kind: 'income',
        severity: 'warn',
        title: `Your income is mostly estimated`,
        detail: `Only ${rel}% is manual in the last ${range}.`,
      });
    }

    const missingManualDays = ctx?.incomeMetrics?.missingManualDays ?? 0;
    if (missingManualDays >= 5) {
      alerts.push({
        kind: 'income',
        severity: 'warn',
        title: `No manual income logged on ${missingManualDays} day(s)`,
        detail: `Last ${range}.`,
      });
    }

    const top3 = ctx?.categoryInsights?.top3 ?? [];
    const groceries = top3.find((x: any) => String(x?.category ?? '').toLowerCase() === 'groceries');

    const groceriesPct = groceries?.deltaPct ?? null;
    if (groceriesPct !== null && groceriesPct >= 30) {
      alerts.push({
        kind: 'spend',
        severity: 'warn',
        title: `You spent ${groceriesPct}% more on groceries`,
        detail: `Compared to the previous ${range}.`,
      });
    }

    const costDeltaPct = ctx?.comparison?.deltaPct?.cost ?? null;
    if (costDeltaPct !== null && costDeltaPct >= 50) {
      alerts.push({
        kind: 'spend',
        severity: 'bad',
        title: `Spending spiked by ${costDeltaPct}%`,
        detail: `Vs previous ${range}.`,
      });
    }

    const me = new Types.ObjectId(user._id);
    const house = new Types.ObjectId((user as any).house);

    const balances = await this.balanceModel
      .find({
        house,
        $or: [{ from: me }, { to: me }],
      })
      .select({ from: 1, to: 1, amountCents: 1, createdAt: 1, updatedAt: 1 })
      .lean();

    const iOweMap = new Map<string, { cents: number; oldest?: Date }>();
    const owedToMeMap = new Map<string, { cents: number; oldest?: Date }>();

    const pickDate = (r: any) =>
      r?.createdAt ? new Date(r.createdAt) : r?.updatedAt ? new Date(r.updatedAt) : null;

    for (const r of balances as any[]) {
      const from = new Types.ObjectId(r.from as any).toString();
      const to = new Types.ObjectId(r.to as any).toString();
      const cents = Number(r.amountCents ?? 0);
      if (!Number.isFinite(cents) || cents <= 0) continue;

      const dt = pickDate(r);

      if (from === me.toString()) {
        const cur = iOweMap.get(to) ?? { cents: 0, oldest: dt ?? undefined };
        cur.cents += cents;
        if (dt && (!cur.oldest || dt < cur.oldest)) cur.oldest = dt;
        iOweMap.set(to, cur);
      } else if (to === me.toString()) {
        const cur = owedToMeMap.get(from) ?? { cents: 0, oldest: dt ?? undefined };
        cur.cents += cents;
        if (dt && (!cur.oldest || dt < cur.oldest)) cur.oldest = dt;
        owedToMeMap.set(from, cur);
      }
    }

    const userIds = Array.from(new Set([...iOweMap.keys(), ...owedToMeMap.keys()]));
    if (userIds.length) {
      const users = await this.userModel.find({ _id: { $in: userIds } }).select({ name: 1 }).lean();
      const nameMap = new Map(users.map((u) => [u._id.toString(), u?.name ?? 'Unknown']));

      for (const [userId, v] of owedToMeMap.entries()) {
        const amount = this.toDollars(v.cents);
        if (amount < 1) continue;

        const days = v.oldest ? Math.floor((Date.now() - v.oldest.getTime()) / (1000 * 60 * 60 * 24)) : null;

        alerts.push({
          kind: 'balance',
          severity: amount >= 50 ? 'bad' : 'warn',
          title: `${nameMap.get(userId) ?? 'Someone'} hasn’t settled ${this.money(amount)}`,
          detail: days !== null ? `Outstanding for ${days} day(s).` : `Outstanding balance.`,
        });
      }

      for (const [userId, v] of iOweMap.entries()) {
        const amount = this.toDollars(v.cents);
        if (amount < 1) continue;

        const days = v.oldest ? Math.floor((Date.now() - v.oldest.getTime()) / (1000 * 60 * 60 * 24)) : null;

        alerts.push({
          kind: 'balance',
          severity: amount >= 50 ? 'warn' : 'good',
          title: `You haven’t settled ${this.money(amount)} to ${nameMap.get(userId) ?? 'someone'}`,
          detail: days !== null ? `Pending for ${days} day(s).` : `Pending balance.`,
        });
      }
    }

    return alerts.slice(0, 6);
  }

  private buildInsights(input: {
    range: string;
    summary: {
      cost: number;
      income: { manual: number; estimate: number };
      netConfirmed: number;
      netProjected: number;
    };
    breakdown?: { category: string; amount: number; percent: number }[];
    comparison?: {
      deltaPct?: {
        cost?: number | null;
        netProjected?: number | null;
      };
    };
  }) {
    const insights: any[] = [];
    const { summary, breakdown, comparison, range } = input;

    if (summary.cost > summary.income.manual) {
      insights.push({
        title: 'Spending exceeded confirmed income',
        detail: `You spent more than your confirmed income in the last ${range}.`,
        severity: 'bad',
      });
    }

    if (summary.income.manual === 0 && summary.income.estimate > 0) {
      insights.push({
        title: 'No manual income logged',
        detail: `Only estimated income recorded for the last ${range}.`,
        severity: 'warn',
      });
    }

    if (breakdown?.length) {
      const top = breakdown[0];
      if (top.percent >= 50) {
        insights.push({
          title: `${top.category} dominates spending`,
          detail: `${top.category} accounts for ${top.percent}% of your expenses.`,
          severity: 'warn',
        });
      }
    }

    const costDelta = comparison?.deltaPct?.cost;
    if (costDelta && costDelta > 50) {
      insights.push({
        title: 'Spending spike detected',
        detail: `Your spending increased by ${costDelta}% vs last period.`,
        severity: 'bad',
      });
    }

    const netDelta = comparison?.deltaPct?.netProjected;
    if (netDelta && netDelta < -30) {
      insights.push({
        title: 'Projected balance worsened',
        detail: `Your projected net dropped by ${Math.abs(netDelta)}%.`,
        severity: 'warn',
      });
    }

    if (!insights.length) {
      insights.push({
        title: 'Good financial stability',
        detail: 'No major issues detected in this period.',
        severity: 'good',
      });
    }

    return insights;
  }

  // -------------------- Billing savings planner --------------------
  private getBillingOccurrencesThisMonth(
    billing: any,
    monthStart: DateTime,
    monthEnd: DateTime,
    today: DateTime,
    tz: string,
    shareCents: number = billing.amountCents,
  ): Array<{ name: string; category: string; frequency: string; date: string; amount: number; amountCents: number; totalAmount: number; status: 'ran' | 'upcoming' }> {
    const results: ReturnType<typeof this.getBillingOccurrencesThisMonth> = [];

    // amount / amountCents are YOUR share (what the planner budgets for); totalAmount is the whole bill
    const addOcc = (dt: DateTime, status: 'ran' | 'upcoming') => {
      results.push({
        name: billing.name,
        category: billing.category,
        frequency: billing.frequency,
        date: this.toDayKey(dt),
        amount: this.toDollars(shareCents),
        amountCents: shareCents,
        totalAmount: this.toDollars(billing.amountCents),
        status,
      });
    };

    const nextRun = DateTime.fromJSDate(new Date(billing.nextRunAt), { zone: tz }).startOf('day');
    const lastRun = billing.lastRunAt
      ? DateTime.fromJSDate(new Date(billing.lastRunAt), { zone: tz }).startOf('day')
      : null;

    if (billing.frequency === BillingFrequency.weekly) {
      // "Ran": walk backwards from lastRunAt to collect all weekly runs within this month
      if (lastRun) {
        let cur = lastRun;
        while (cur >= monthStart) {
          if (cur <= monthEnd) addOcc(cur, 'ran');
          cur = cur.minus({ weeks: 1 });
        }
      }

      // "Upcoming": walk forwards from nextRunAt to collect all scheduled runs within this month
      let cur = nextRun;
      while (cur < monthStart) cur = cur.plus({ weeks: 1 });
      while (cur <= monthEnd) {
        addOcc(cur, 'upcoming');
        cur = cur.plus({ weeks: 1 });
      }
    } else {
      // Monthly or yearly: at most one occurrence per month

      // "Ran": lastRunAt fell within this month
      if (lastRun && lastRun >= monthStart && lastRun <= monthEnd) {
        addOcc(lastRun, 'ran');
      }

      // "Upcoming": nextRunAt falls within this month
      if (nextRun >= monthStart && nextRun <= monthEnd) {
        addOcc(nextRun, 'upcoming');
      }
    }

    return results;
  }

  /** One doc per day: adds up the numbers of the house row and the person's own (income) row. */
  private mergeDayDocs(docs: any[]): Map<string, any> {
    const skip = new Set(['_id', 'user', 'house', 'day', 'dayKey', 'createdAt', 'updatedAt', '__v']);
    const add = (into: any, from: any) => {
      for (const [k, v] of Object.entries(from ?? {})) {
        if (skip.has(k)) continue;
        if (typeof v === 'number') into[k] = (Number(into[k]) || 0) + v;
        else if (v && typeof v === 'object' && !(v instanceof Date) && !(v as any)._bsontype) {
          into[k] = into[k] && typeof into[k] === 'object' ? into[k] : {};
          add(into[k], v);
        }
      }
    };
    const out = new Map<string, any>();
    for (const d of docs) {
      const cur = out.get(d.dayKey);
      if (!cur) out.set(d.dayKey, { dayKey: d.dayKey, day: d.day });
      add(out.get(d.dayKey), d);
    }
    return out;
  }

  private async buildBillingSavingsPlanner(user: IUser, anchorDayKey: string) {
    const tz = 'Australia/Melbourne';
    const today = DateTime.now().setZone(tz).startOf('day');
    const anchor = this.parseDayKey(anchorDayKey, tz);
    const monthStart = anchor.startOf('month');
    const monthEnd = anchor.endOf('month').startOf('day');

    const [billings, analyticsDocs] = await Promise.all([
      this.billingModel
        .find({
          house: { $in: [user.house ?? null, null] }, // house bills + your personal bills (filtered to you below)
          isActive: true,
          // Only bills you're part of (same as the Bills page): ones you share in or pay for
          $and: [
            { $or: [{ endDate: null }, { endDate: { $gte: monthStart.toJSDate() } }] },
            { $or: [{ sharedBy: new Types.ObjectId(user._id) }, { paidBy: new Types.ObjectId(user._id) }] },
          ],
        })
        .lean(),
      this.analyticsModel
        .find({
          user: user._id,
          house: { $in: [user.house ?? null, null] }, // house spending + own income
          dayKey: { $in: this.listDayKeys(monthStart, today < monthEnd ? today : monthEnd) },
        })
        .lean(),
    ]);

    let mtdCostCents = 0;
    let mtdManualCents = 0;
    for (const d of analyticsDocs as any[]) {
      mtdCostCents += Number(d?.totals?.cost?.amountCents) || 0;
      mtdManualCents += Number(d?.incomeBySource?.manual) || 0;
    }

    // The month's pay not received yet: paydays not confirmed count too (they most likely came);
    // "didn't get paid" ones don't
    const live = await this.liveIncome(user._id, this.toDayKey(monthStart), this.toDayKey(monthEnd));
    let toComeCents = 0;
    let notConfirmedCents = 0;
    for (const v of live.values()) {
      toComeCents += v.toComeCents;
      notConfirmedCents += v.notConfirmedCents;
    }
    const monthIncomeCents = mtdManualCents + toComeCents + notConfirmedCents;

    const ran: ReturnType<typeof this.getBillingOccurrencesThisMonth> = [];
    const upcoming: ReturnType<typeof this.getBillingOccurrencesThisMonth> = [];

    for (const b of billings as any[]) {
      // Your share, as on the Bills page: split evenly between the people sharing it; nothing if you only pay it
      const sharers = (b.sharedBy ?? []).map(String);
      const shareCents = sharers.includes(String(user._id)) ? Math.round(b.amountCents / sharers.length) : 0;
      if (shareCents <= 0) continue;
      const occs = this.getBillingOccurrencesThisMonth(b, monthStart, monthEnd, today, tz, shareCents);
      for (const occ of occs) {
        if (occ.status === 'ran') ran.push(occ);
        else upcoming.push(occ);
      }
    }

    const ranCents = ran.reduce((s, x) => s + x.amountCents, 0);
    const upcomingCents = upcoming.reduce((s, x) => s + x.amountCents, 0);
    const totalBillingCents = ranCents + upcomingCents;

    // What's left by the end of the month: the month's pay (received, waiting and still to come),
    // minus spending so far and the bills still to run
    const netAfterAllCents = monthIncomeCents - mtdCostCents - upcomingCents;

    const suggestions: Array<{ message: string; severity: 'good' | 'warn' | 'bad' }> = [];

    if (upcomingCents === 0 && totalBillingCents > 0) {
      suggestions.push({ message: 'All bills for this month have already run.', severity: 'good' });
    } else if (upcomingCents > 0) {
      if (monthIncomeCents === 0) {
        suggestions.push({
          message: `No pay this month yet — you have ${this.money(this.toDollars(upcomingCents))} in upcoming bills.`,
          severity: 'warn',
        });
      } else if (netAfterAllCents >= 0) {
        suggestions.push({
          message: `You'll have about ${this.money(this.toDollars(netAfterAllCents))} left after this month's bills.`,
          severity: 'good',
        });
      } else {
        const shortfall = this.toDollars(Math.abs(netAfterAllCents));
        suggestions.push({
          message: `You'll be about ${this.money(shortfall)} short for this month's bills.`,
          severity: 'bad',
        });
        suggestions.push({
          message: 'Try spending a little less until your next pay.',
          severity: 'warn',
        });
      }
    }

    if (monthIncomeCents > 0 && mtdCostCents / monthIncomeCents > 0.8 && upcomingCents > 0) {
      suggestions.push({
        message: 'You’ve already spent over 80% of this month’s pay, with bills still to come.',
        severity: 'warn',
      });
    }

    return {
      month: monthStart.toFormat('yyyy-LL'),
      bills: { ran, upcoming },
      totals: {
        ran: this.toDollars(ranCents),
        upcoming: this.toDollars(upcomingCents),
        total: this.toDollars(totalBillingCents),
      },
      budget: {
        mtdIncome: this.toDollars(mtdManualCents),
        incomeToCome: this.toDollars(toComeCents),
        incomeNotConfirmed: this.toDollars(notConfirmedCents),
        monthIncome: this.toDollars(monthIncomeCents),
        mtdCosts: this.toDollars(mtdCostCents),
        bufferAfterUpcoming: this.toDollars(netAfterAllCents),
      },
      suggestions,
    };
  }

  // -------------------- Utilities --------------------
  private buildCostCategoryPie(
    categoryCents: Record<string, number>,
    totalCostCents: number
  ) {
    const rows = Object.entries(categoryCents)
      .map(([category, cents]) => ({
        category,
        cents: Number(cents) || 0,
      }))
      .filter((x) => x.cents > 0)
      .sort((a, b) => b.cents - a.cents);

    return rows.map((r) => ({
      category: r.category,
      amount: this.toDollars(r.cents),
      percent:
        totalCostCents > 0
          ? Number(((r.cents / totalCostCents) * 100).toFixed(1))
          : 0,
    }));
  }

  private todayKey(tz: string) {
    // keep your dayKey format stable
    return DateTime.now().setZone(tz).toFormat('yyyy-LL-dd');
  }

  private getLastNDays(anchor: string, n: number, tz: string) {
    // rolling list, inclusive
    const end = this.parseDayKey(anchor, tz);
    const start = end.minus({ days: n - 1 }).startOf('day');
    return this.listDayKeys(start, end);
  }

  private shiftDayKey(dayKey: string, days: number, tz: string) {
    const dt = this.parseDayKey(dayKey, tz).plus({ days });
    return this.toDayKey(dt);
  }

  private toDollars(cents: number) {
    return Number((cents / 100).toFixed(2));
  }

  private money(v: number) {
    const n = Number.isFinite(v) ? v : 0;
    return `$${n.toFixed(2)}`;
  }
}