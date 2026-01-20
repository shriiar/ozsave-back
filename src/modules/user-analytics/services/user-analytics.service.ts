import { BadRequestException, Injectable } from '@nestjs/common';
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

type InsightInput = {
    range: "7d" | "14d" | "30d";
    summary: {
        cost: number;
        manual: number;
        estimate: number;
        netConfirmed: number;
        netProjected: number;
    };
    breakdown?: Array<{ category: string; amount: number; percent: number }>;
    comparison?: {
        prev: {
            cost: number;
            income: { manual: number; estimate: number };
            netConfirmed: number;
            netProjected: number;
        };
        delta: {
            cost: number;
            manual: number;
            estimate: number;
            netConfirmed: number;
            netProjected: number;
        };
        deltaPct: {
            cost: number | null;
            manual: number | null;
            estimate: number | null;
            netConfirmed: number | null;
            netProjected: number | null;
        };
    };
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

        const currentKeys = this.getLastNDays(endDayKey, n, tz);
        const prevAnchor = this.shiftDayKey(endDayKey, -n, tz);
        const prevKeys = this.getLastNDays(prevAnchor, n, tz);

        // ONE query for both sets
        const allKeys = Array.from(new Set([...currentKeys, ...prevKeys]));
        const docs = await this.analyticsModel
            .find({
                user: user._id,
                house: user.house,
                dayKey: { $in: allKeys },
            })
            .lean();

        // maps for quick lookup + category sum for CURRENT period only
        const byDayKey = new Map<string, any>();
        const currentKeySet = new Set(currentKeys);
        const categoryCents: Record<string, number> = {};

        for (const d of docs as any[]) {
            byDayKey.set(d.dayKey, d);

            if (!currentKeySet.has(d.dayKey)) continue;

            const byCat = d?.costByCategory ?? {};
            const entries = byCat instanceof Map ? Array.from(byCat.entries()) : Object.entries(byCat);

            for (const [rawKey, rawVal] of entries) {
                const key = (String(rawKey || 'Uncategorized')).trim() || 'Uncategorized';
                const cents = Number(rawVal) || 0;
                if (cents === 0) continue;
                categoryCents[key] = (categoryCents[key] ?? 0) + cents;
            }
        }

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

        const cur = buildRowsAndTotals(currentKeys);
        const prev = buildRowsAndTotals(prevKeys);

        const pie = this.buildCostCategoryPie(categoryCents, cur.totals.costCents);

        const pct = (delta: number, base: number) => {
            if (base === 0) return null;
            return Number(((delta / base) * 100).toFixed(1));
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

        const insights = this.buildInsights({
            range,
            summary: curSummary,
            breakdown: pie,
            comparison,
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
        };
    }

    private buildCostCategoryPie(categoryCents: Record<string, number>, totalCostCents: number) {
        const rows = Object.entries(categoryCents)
            .map(([category, cents]) => ({ category, cents: Number(cents) || 0 }))
            .filter((x) => x.cents > 0)
            .sort((a, b) => b.cents - a.cents);

        if (rows.length === 0) return [];

        const otherThreshold = 0.05; // 5%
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

        // iOwe: I am "from"
        const iOweMap = new Map<string, number>();
        // owedToMe: I am "to"
        const owedToMeMap = new Map<string, number>();

        for (const r of rows) {
            const from = new Types.ObjectId(r.from as any).toString();
            const to = new Types.ObjectId(r.to as any).toString();
            const cents = Number(r.amountCents ?? 0);

            if (!Number.isFinite(cents) || cents <= 0) continue;

            if (from === me.toString()) {
                iOweMap.set(to, (iOweMap.get(to) ?? 0) + cents);
            }
            else if (to === me.toString()) {
                owedToMeMap.set(from, (owedToMeMap.get(from) ?? 0) + cents);
            }
        }

        // ---------- FETCH USER DETAILS ----------
        const userIds = new Set<string>([
            ...iOweMap.keys(),
            ...owedToMeMap.keys(),
        ]);

        const users = await this.userModel.find({
            _id: { $in: Array.from(userIds) }
        })
            .select({ name: 1, email: 1 })
            .lean();

        const userMap = new Map(
            users.map(u => [u._id.toString(), u])
        );

        // ---------- FORMAT LIST ----------
        const toList = (m: Map<string, number>) =>
            Array.from(m.entries())
                .map(([userId, amountCents]) => {
                    const u = userMap.get(userId);
                    return {
                        userId,
                        name: u?.name ?? "Unknown",
                        email: u?.email ?? "",
                        amountCents,
                        amount: this.toDollars(amountCents),
                    };
                })
                .sort((a, b) => b.amountCents - a.amountCents);

        const iOwe = toList(iOweMap);
        const owedToMe = toList(owedToMeMap);

        const sumCents = (arr: { amountCents: number }[]) =>
            arr.reduce((acc, x) => acc + (x.amountCents ?? 0), 0);

        const iOweCents = sumCents(iOwe);
        const owedToMeCents = sumCents(owedToMe);

        return {
            totals: {
                youOwe: this.toDollars(iOweCents),
                owedToYou: this.toDollars(owedToMeCents),
                net: this.toDollars(owedToMeCents - iOweCents),
            },
            youOwe: iOwe,
            owedToYou: owedToMe,
        };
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
        const insights = [];

        const { summary, breakdown, comparison, range } = input;

        // 1. Spending > income
        if (summary.cost > summary.income.manual) {
            insights.push({
                title: "Spending exceeded confirmed income",
                detail: `You spent more than your confirmed income in the last ${range}.`,
                severity: "bad",
            });
        }

        // 2. Only estimate income
        if (summary.income.manual === 0 && summary.income.estimate > 0) {
            insights.push({
                title: "No manual income logged",
                detail: `Only estimated income recorded for the last ${range}.`,
                severity: "warn",
            });
        }

        // 3. Dominant category
        if (breakdown?.length) {
            const top = breakdown[0];

            if (top.percent >= 50) {
                insights.push({
                    title: `${top.category} dominates spending`,
                    detail: `${top.category} accounts for ${top.percent}% of your expenses.`,
                    severity: "warn",
                });
            }
        }

        // 4. Spending spike
        const costDelta = comparison?.deltaPct?.cost;
        if (costDelta && costDelta > 50) {
            insights.push({
                title: "Spending spike detected",
                detail: `Your spending increased by ${costDelta}% vs last period.`,
                severity: "bad",
            });
        }

        // 5. Projected net worsened
        const netDelta = comparison?.deltaPct?.netProjected;
        if (netDelta && netDelta < -30) {
            insights.push({
                title: "Projected balance worsened",
                detail: `Your projected net dropped by ${Math.abs(netDelta)}%.`,
                severity: "warn",
            });
        }

        // fallback
        if (!insights.length) {
            insights.push({
                title: "Good financial stability",
                detail: "No major issues detected in this period.",
                severity: "good",
            });
        }

        return insights;
    }

    private toDollars(cents: number) {
        return Number((cents / 100).toFixed(2));
    }
}