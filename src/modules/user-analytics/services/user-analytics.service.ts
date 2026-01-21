import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { User } from 'src/modules/users/user/users.model';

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
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) { }

  async getPeriodDashboard(user: IUser, range: RangeKey = '7d', anchor?: string) {
    const tz = 'Australia/Melbourne';
    const n = range === '14d' ? 14 : range === '30d' ? 30 : 7;

    const endDayKey = anchor ?? this.todayKey(tz);

    // current period + previous same-length period
    const currentKeys = this.getLastNDays(endDayKey, n, tz);
    const prevAnchor = this.shiftDayKey(endDayKey, -n, tz);
    const prevKeys = this.getLastNDays(prevAnchor, n, tz);

    // always fetch last 30d + previous 30d (trend + health)
    const trendKeys = this.getLastNDays(endDayKey, 30, tz);
    const prevTrendAnchor = this.shiftDayKey(endDayKey, -30, tz);
    const prevTrendKeys = this.getLastNDays(prevTrendAnchor, 30, tz);

    // ONE query for everything
    const allKeys = Array.from(new Set([...currentKeys, ...prevKeys, ...trendKeys, ...prevTrendKeys]));
    const docs = await this.analyticsModel
      .find({
        user: user._id,
        house: user.house,
        dayKey: { $in: allKeys },
      })
      .lean();

    const byDayKey = new Map<string, any>();
    for (const d of docs as any[]) byDayKey.set(d.dayKey, d);

    const buildRowsAndTotals = (keys: string[]) => {
      let totalCost = 0;
      let totalManual = 0;
      let totalEstimate = 0;

      const rows: Row[] = keys.map((dayKey) => {
        const d = byDayKey.get(dayKey);

        const costCents = Number(d?.totals?.cost?.amountCents) || 0;

        const incomeBySource = d?.incomeBySource ?? {};
        const manualCents = Number(incomeBySource?.manual) || 0;
        const estimateCents = Number(incomeBySource?.estimate) || 0;

        const netCents = manualCents + estimateCents - costCents;

        totalCost += costCents;
        totalManual += manualCents;
        totalEstimate += estimateCents;

        return { dayKey, costCents, manualCents, estimateCents, netCents };
      });

      return {
        rows,
        totals: {
          costCents: totalCost,
          manualCents: totalManual,
          estimateCents: totalEstimate,
          netConfirmedCents: totalManual - totalCost,
          netProjectedCents: totalManual + totalEstimate - totalCost,
        },
      };
    };

    const pct = (delta: number, base: number) => {
      if (base === 0) return null;
      return Number(((delta / base) * 100).toFixed(1));
    };

    const pctOf = (num: number, den: number) => {
      if (den === 0) return null;
      return Number(((num / den) * 100).toFixed(1));
    };

    const toSummary = (t: any) => ({
      cost: this.toDollars(t.costCents),
      income: {
        manual: this.toDollars(t.manualCents),
        estimate: this.toDollars(t.estimateCents),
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

    // ---------- COST TRENDS 30D ----------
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

    // ---------- INCOME (1,2,3,4) ----------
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

    // ---------- SMART ALERTS (keep, plus income hooks) ----------
    const smartAlerts = await this.buildSmartAlerts(user, {
      range,
      categoryInsights,
      incomeMetrics,
    });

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
        },
        net: cur.rows.map((r) => this.toDollars(r.netCents)),
      },

      summary: curSummary,

      breakdown: {
        costByCategory: pie,
      },

      comparison,
      insights,

      // existing C/D/E/F you added
      categoryInsights,
      costTrends,
      houseHealth,
      smartAlerts,

      // NEW income features
      incomeMetrics,
      incomeTrends30d,
      incomeAlerts,
    };
  }

  // -------------------- Income: 1,3,4 metrics --------------------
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

    // missing manual days: manual == 0 AND (estimate > 0 OR cost > 0)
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

  // -------------------- Income: 2) trends 30d + stats --------------------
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

  // -------------------- Income: 4) alerts --------------------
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

  // -------------------- C) category sums for any key list --------------------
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

  // -------------------- D) cost trends (30d) --------------------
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


  // -------------------- E) house health meter --------------------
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

  // -------------------- F) smart alerts --------------------
  private async buildSmartAlerts(
    user: IUser,
    ctx: {
      range: RangeKey;
  
      // make everything optional so we can safely call this always
      categoryInsights?: { top3?: any[]; headline?: string | null };
      incomeMetrics?: {
        coverage?: { confirmedPct?: number | null; projectedPct?: number | null };
        reliability?: { confirmedRatioPct?: number | null };
        missingManualDays?: number;
      };
  
      // if you ever want to use period comparison later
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
  
    // ---------- Income alerts ----------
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
  
    // ---------- Spend alerts (category spike example) ----------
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
  
    // OPTIONAL: spend spike from comparison (guarded)
    const costDeltaPct = ctx?.comparison?.deltaPct?.cost ?? null;
    if (costDeltaPct !== null && costDeltaPct >= 50) {
      alerts.push({
        kind: 'spend',
        severity: 'bad',
        title: `Spending spiked by ${costDeltaPct}%`,
        detail: `Vs previous ${range}.`,
      });
    }
  
    // ---------- Balance alerts ----------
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

  // -------------------- Existing insights --------------------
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

  // -------------------- Utilities --------------------
  private buildCostCategoryPie(categoryCents: Record<string, number>, totalCostCents: number) {
    const rows = Object.entries(categoryCents)
      .map(([category, cents]) => ({ category, cents: Number(cents) || 0 }))
      .filter((x) => x.cents > 0)
      .sort((a, b) => b.cents - a.cents);

    if (rows.length === 0) return [];

    const otherThreshold = 0.05;
    const otherCutoff = Math.floor(totalCostCents * otherThreshold);

    let otherCents = 0;
    const kept: { category: string; cents: number }[] = [];

    for (const r of rows) {
      if (r.cents < otherCutoff) otherCents += r.cents;
      else kept.push(r);
    }

    if (otherCents > 0) kept.push({ category: 'Other', cents: otherCents });

    return kept.map((r) => ({
      category: r.category,
      amount: this.toDollars(r.cents),
      percent: totalCostCents > 0 ? Number(((r.cents / totalCostCents) * 100).toFixed(1)) : 0,
    }));
  }

  private todayKey(tz: string) {
    return new Date().toLocaleDateString('en-CA', { timeZone: tz });
  }

  private getLastNDays(anchor: string, n: number, tz: string) {
    const [y, m, d] = anchor.split('-').map(Number);
    const end = new Date(Date.UTC(y, m - 1, d));

    const keys: string[] = [];
    for (let i = n - 1; i >= 0; i--) {
      const dt = new Date(end);
      dt.setUTCDate(dt.getUTCDate() - i);
      keys.push(dt.toLocaleDateString('en-CA', { timeZone: tz }));
    }
    return keys;
  }

  private shiftDayKey(dayKey: string, days: number, tz: string) {
    const [y, m, d] = dayKey.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    dt.setUTCDate(dt.getUTCDate() + days);
    return dt.toLocaleDateString('en-CA', { timeZone: tz });
  }

  private toDollars(cents: number) {
    return Number((cents / 100).toFixed(2));
  }

  private money(v: number) {
    const n = Number.isFinite(v) ? v : 0;
    return `$${n.toFixed(2)}`;
  }
}