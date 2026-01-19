import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { User } from 'src/modules/users/user/users.model';

type WeeklyRow = {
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

    async getWeeklyDashboard(user: IUser, anchor?: string) {
        const tz = 'Australia/Melbourne';

        const endDayKey = anchor ?? this.todayKey(tz);
        const dayKeys = this.getLastNDays(endDayKey, 7, tz);

        const docs = await this.analyticsModel
            .find({
                user: user._id,
                house: user.house,
                dayKey: { $in: dayKeys },
            })
            .lean();

        // Build quick lookup + category sum in ONE pass
        const byDayKey = new Map<string, any>();
        const categoryCents: Record<string, number> = {};

        for (const d of docs as any[]) {
            byDayKey.set(d.dayKey, d);

            // IMPORTANT: must match your model field name
            // if your field is costByCategory, keep this:
            const byCat = d?.costByCategory ?? {}; // map or plain object

            // normalize map/object
            const entries =
                byCat instanceof Map ? Array.from(byCat.entries()) : Object.entries(byCat);

            for (const [rawKey, rawVal] of entries) {
                const key = (String(rawKey || 'Uncategorized')).trim() || 'Uncategorized';
                const cents = Number(rawVal) || 0;
                if (cents === 0) continue;
                categoryCents[key] = (categoryCents[key] ?? 0) + cents;
            }
        }

        // Build rows + totals
        let totalCost = 0;
        let totalManual = 0;
        let totalEstimate = 0;

        const rows: WeeklyRow[] = dayKeys.map((dayKey) => {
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

        // Pie data: group small slices into "Other" (keeps UI readable)
        const pie = this.buildCostCategoryPie(categoryCents, totalCost);

        return {
            range: '7d',
            start: dayKeys[0],
            end: dayKeys[6],

            labels: rows.map((r) => r.dayKey),

            series: {
                cost: rows.map((r) => this.toDollars(r.costCents)),
                income: {
                    manual: rows.map((r) => this.toDollars(r.manualCents)),
                    estimate: rows.map((r) => this.toDollars(r.estimateCents)),
                },
                net: rows.map((r) => this.toDollars(r.netCents)),
            },

            summary: {
                cost: this.toDollars(totalCost),
                income: {
                    manual: this.toDollars(totalManual),
                    estimate: this.toDollars(totalEstimate),
                },
                netConfirmed: this.toDollars(totalManual - totalCost),
                netProjected: this.toDollars(totalManual + totalEstimate - totalCost),
            },

            // NEW: pie chart breakdown
            breakdown: {
                costByCategory: pie, // [{ category, amount, percent }]
            },
        };
    }

    private buildCostCategoryPie(categoryCents: Record<string, number>, totalCostCents: number) {
        const rows = Object.entries(categoryCents)
            .map(([category, cents]) => ({
                category,
                cents: Number(cents) || 0,
            }))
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
            percent:
                totalCostCents > 0
                    ? Number(((r.cents / totalCostCents) * 100).toFixed(1))
                    : 0,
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

    private toDollars(cents: number) {
        return Number((cents / 100).toFixed(2));
    }
}