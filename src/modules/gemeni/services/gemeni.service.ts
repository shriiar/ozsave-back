import { Injectable, InternalServerErrorException } from "@nestjs/common";
import { InjectModel } from "@nestjs/mongoose";
import { ConfigService } from "@nestjs/config";
import { GoogleGenAI } from "@google/genai";
import { Model, Types } from "mongoose";
import { Billing } from "src/modules/billing/billing.model";
import { UserAnalytics } from "src/modules/user-analytics/user-analytics.model";
import { User } from "src/modules/users/user/users.model";

export type PeriodInsight = {
    summary: string;
    suggestions: string[];
    warning: string;
};

export type FinancialInsightsResponse = {
    weekly: PeriodInsight;
    fortnightly: PeriodInsight;
    monthly: PeriodInsight;
    historicalComparison: Record<string, string>;
    overallObservation: string;
};

export type CurrentPeriodMetrics = {
    manualIncomeCents: number;
    estimatedIncomeCents: number;
    totalCostCents: number;
    manualNetCents: number;
    projectedNetCents: number;
    incomeCount?: number;
    costCount?: number;
    topCostCategories?: Record<string, number>;
    elapsedDays?: number;
    totalDays?: number;
    upcomingBillingCents?: number;
};

export type HistoricalMonthSnapshot = {
    monthKey: string;
    manualIncomeCents: number;
    estimatedIncomeCents: number;
    totalCostCents: number;
    manualNetCents: number;
    projectedNetCents: number;
    incomeCount?: number;
    costCount?: number;
    topCostCategories?: Record<string, number>;
};

export type HistoricalWeekSnapshot = {
    periodKey: string;
    manualIncomeCents: number;
    estimatedIncomeCents: number;
    totalCostCents: number;
    manualNetCents: number;
    projectedNetCents: number;
    incomeCount?: number;
    costCount?: number;
    topCostCategories?: Record<string, number>;
};

export type HistoricalFortnightSnapshot = {
    periodKey: string;
    manualIncomeCents: number;
    estimatedIncomeCents: number;
    totalCostCents: number;
    manualNetCents: number;
    projectedNetCents: number;
    incomeCount?: number;
    costCount?: number;
    topCostCategories?: Record<string, number>;
};

export type PeriodAnalyticsInput = {
    current: CurrentPeriodMetrics;
    previousWeeks?: HistoricalWeekSnapshot[];
    previousFortnights?: HistoricalFortnightSnapshot[];
    previousThreeMonths: HistoricalMonthSnapshot[];
};

export type FinancialInsightsInput = {
    currency?: string;
    asOfDate?: string;
    context?: {
        weekDefinition?: string;
        fortnightDefinition?: string;
        monthDefinition?: string;
        historyMonthKeys?: string[];
        historyWeekKeys?: string[];
        historyFortnightKeys?: string[];
        timezone?: string;
        incomeVariability?: "low" | "medium" | "high";
        costVariability?: "low" | "medium" | "high";
    };
    weekly: PeriodAnalyticsInput;
    fortnightly: PeriodAnalyticsInput;
    monthly: PeriodAnalyticsInput;
};

type GenerateSummaryFromDataInput = {
    userId: string;
    houseId: string | null; // null: not in a house
    asOfDate?: Date;
};

type AggregatedPeriodData = {
    manualIncomeCents: number;
    estimatedIncomeCents: number;
    totalCostCents: number;
    manualNetCents: number;
    projectedNetCents: number;
    incomeCount: number;
    costCount: number;
    topCostCategories: Record<string, number>;
};

@Injectable()
export class GemeniService {
    private readonly ai: GoogleGenAI;
    private readonly model: string;
    private readonly minimumResponseMs: number;

    constructor(
        private readonly configService: ConfigService,
        @InjectModel(UserAnalytics.name)
        private readonly analyticsModel: Model<UserAnalytics>,
        @InjectModel(Billing.name)
        private readonly billingModel: Model<Billing>,
        @InjectModel(User.name)
        private readonly userModel: Model<User>,
    ) {
        const apiKey = this.configService.get<string>("GEMINI_API_KEY");
        const model = this.configService.get<string>("GEMINI_MODEL") || "gemini-2.5-flash";

        if (!apiKey) {
            throw new Error("GEMINI_API_KEY is missing");
        }

        this.ai = new GoogleGenAI({ apiKey });
        this.model = model;
        this.minimumResponseMs = Number(this.configService.get<string>("GEMINI_SUMMARY_MIN_RESPONSE_MS") || 5000);
    }

    async generateSummaryFromData(
        input: GenerateSummaryFromDataInput,
    ): Promise<FinancialInsightsResponse> {
        const startedAt = Date.now();
        const now = input.asOfDate ?? new Date();
        const userObjectId = this.toObjectId(input.userId, "userId");
        const houseObjectId = input.houseId ? this.toObjectId(input.houseId, "houseId") : null;

        const user = await this.userModel.findById(userObjectId).lean();

        if (!user) {
            throw new InternalServerErrorException("User not found");
        }

        const cachedSummary = user?.settings?.ai?.summary ?? null;
        const summaryNextRunAt = user?.settings?.ai?.summaryNextRunAt
            ? new Date(user.settings.ai.summaryNextRunAt)
            : null;

        if (this.canUseCachedSummary(now, summaryNextRunAt, cachedSummary)) {
            await this.ensureMinimumResponseTime(startedAt);
            return cachedSummary as FinancialInsightsResponse;
        }

        const payload = await this.buildFinancialInsightsInput({
            userId: userObjectId,
            houseId: houseObjectId,
            asOfDate: now,
        });

        const generatedSummary = await this.generateSummary(payload);

        await this.userModel.findByIdAndUpdate(userObjectId, {
            $set: {
                "settings.ai.summary": generatedSummary,
                "settings.ai.summaryNextRunAt": this.getNextSummaryRunAt(now),
            },
        });

        await this.ensureMinimumResponseTime(startedAt);
        return generatedSummary;
    }

    async generateSummary(input: FinancialInsightsInput): Promise<FinancialInsightsResponse> {
        const prompt = this.buildPrompt(input);

        try {
            const response = await this.ai.models.generateContent({
                model: this.model,
                contents: prompt,
            });

            const rawText = response.text?.trim();

            if (!rawText) {
                throw new Error("Gemini returned an empty response");
            }

            return this.parseResponse(rawText, input.context?.historyMonthKeys ?? []);
        } catch (error) {
            console.error("Gemini API error:", error);
            throw new InternalServerErrorException("Failed to generate financial insight");
        }
    }

    private canUseCachedSummary(
        now: Date,
        summaryNextRunAt: Date | null,
        cachedSummary: unknown,
    ): cachedSummary is FinancialInsightsResponse {
        if (!summaryNextRunAt) {
            return false;
        }

        if (now >= summaryNextRunAt) {
            return false;
        }

        return this.isFinancialInsightsResponse(cachedSummary);
    }

    private getNextSummaryRunAt(from: Date): Date {
        return new Date(from.getTime() + 24 * 60 * 60 * 1000);
    }

    private async ensureMinimumResponseTime(startedAt: number): Promise<void> {
        const elapsed = Date.now() - startedAt;
        const remaining = this.minimumResponseMs - elapsed;

        if (remaining > 0) {
            await new Promise((resolve) => setTimeout(resolve, remaining));
        }
    }

    private async buildFinancialInsightsInput(params: {
        userId: Types.ObjectId;
        houseId: Types.ObjectId | null;
        asOfDate: Date;
    }): Promise<FinancialInsightsInput> {
        const currentWeeklyRange = this.getCurrentWeekRange(params.asOfDate);
        const currentFortnightRange = this.getRollingFortnightRange(params.asOfDate);
        const currentMonthlyRange = this.getCurrentMonthRange(params.asOfDate);
        const previousThreeMonths = this.getPreviousThreeMonthRanges(params.asOfDate);

        const previousWeeks = this.getPreviousCompletedWeekRanges(currentWeeklyRange.start, 4);
        const previousFortnights = this.getPreviousCompletedFortnightRanges(currentFortnightRange.start, 3);

        const [
            weeklyCurrent,
            fortnightlyCurrent,
            monthlyCurrent,
            weeklyUpcomingBillingCents,
            fortnightlyUpcomingBillingCents,
            monthlyUpcomingBillingCents,
            previousWeekSnapshots,
            previousFortnightSnapshots,
            previousMonthSnapshots,
            variability,
        ] = await Promise.all([
            this.getActualPeriodData(params.userId, params.houseId, currentWeeklyRange.start, currentWeeklyRange.end),
            this.getActualPeriodData(
                params.userId,
                params.houseId,
                currentFortnightRange.start,
                currentFortnightRange.end,
            ),
            this.getActualPeriodData(params.userId, params.houseId, currentMonthlyRange.start, currentMonthlyRange.end),
            this.getUpcomingBillingCents(
                params.userId,
                params.houseId,
                currentWeeklyRange.start,
                currentWeeklyRange.end,
            ),
            this.getUpcomingBillingCents(
                params.userId,
                params.houseId,
                currentFortnightRange.start,
                currentFortnightRange.end,
            ),
            this.getUpcomingBillingCents(
                params.userId,
                params.houseId,
                currentMonthlyRange.start,
                currentMonthlyRange.end,
            ),
            Promise.all(
                previousWeeks.map((week) =>
                    this.getHistoricalWeekSnapshot(params.userId, params.houseId, week.start, week.end, week.periodKey),
                ),
            ),
            Promise.all(
                previousFortnights.map((fortnight) =>
                    this.getHistoricalFortnightSnapshot(
                        params.userId,
                        params.houseId,
                        fortnight.start,
                        fortnight.end,
                        fortnight.periodKey,
                    ),
                ),
            ),
            Promise.all(
                previousThreeMonths.map((month) =>
                    this.getHistoricalMonthSnapshot(params.userId, params.houseId, month.start, month.end, month.monthKey),
                ),
            ),
            this.getVariabilityFromHistory(params.userId, params.houseId, previousThreeMonths[0].start, currentMonthlyRange.end),
        ]);

        const weeklyElapsedDays = this.getElapsedDaysInRange(currentWeeklyRange.start, currentWeeklyRange.end, params.asOfDate);
        const fortnightlyElapsedDays = this.getElapsedDaysInRange(
            currentFortnightRange.start,
            currentFortnightRange.end,
            params.asOfDate,
        );
        const monthlyElapsedDays = this.getElapsedDaysInRange(
            currentMonthlyRange.start,
            currentMonthlyRange.end,
            params.asOfDate,
        );

        const weeklyTotalDays = this.getRangeDayCount(currentWeeklyRange.start, currentWeeklyRange.end);
        const fortnightlyTotalDays = this.getRangeDayCount(currentFortnightRange.start, currentFortnightRange.end);
        const monthlyTotalDays = this.getRangeDayCount(currentMonthlyRange.start, currentMonthlyRange.end);

        return {
            currency: "AUD",
            asOfDate: params.asOfDate.toISOString(),
            context: {
                weekDefinition: "Current calendar week so far (Monday to Sunday)",
                fortnightDefinition: "Rolling last 14 days including today",
                monthDefinition: "Current calendar month so far",
                historyMonthKeys: previousMonthSnapshots.map((month) => month.monthKey),
                historyWeekKeys: previousWeekSnapshots.map((week) => week.periodKey),
                historyFortnightKeys: previousFortnightSnapshots.map((fortnight) => fortnight.periodKey),
                timezone: "UTC",
                incomeVariability: variability.incomeVariability,
                costVariability: variability.costVariability,
            },
            weekly: {
                current: {
                    ...weeklyCurrent,
                    elapsedDays: weeklyElapsedDays,
                    totalDays: weeklyTotalDays,
                    upcomingBillingCents: weeklyUpcomingBillingCents,
                },
                previousWeeks: previousWeekSnapshots,
                previousThreeMonths: previousMonthSnapshots,
            },
            fortnightly: {
                current: {
                    ...fortnightlyCurrent,
                    elapsedDays: fortnightlyElapsedDays,
                    totalDays: fortnightlyTotalDays,
                    upcomingBillingCents: fortnightlyUpcomingBillingCents,
                },
                previousFortnights: previousFortnightSnapshots,
                previousThreeMonths: previousMonthSnapshots,
            },
            monthly: {
                current: {
                    ...monthlyCurrent,
                    elapsedDays: monthlyElapsedDays,
                    totalDays: monthlyTotalDays,
                    upcomingBillingCents: monthlyUpcomingBillingCents,
                },
                previousThreeMonths: previousMonthSnapshots,
            },
        };
    }

    private async getHistoricalWeekSnapshot(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
        periodKey: string,
    ): Promise<HistoricalWeekSnapshot> {
        const data = await this.getActualPeriodData(userId, houseId, start, end);
    
        return {
            periodKey,
            manualIncomeCents: data.manualIncomeCents,
            estimatedIncomeCents: data.estimatedIncomeCents,
            totalCostCents: data.totalCostCents,
            manualNetCents: data.manualNetCents,
            projectedNetCents: data.projectedNetCents,
            incomeCount: data.incomeCount,
            costCount: data.costCount,
            topCostCategories: data.topCostCategories,
        };
    }
    
    private async getHistoricalFortnightSnapshot(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
        periodKey: string,
    ): Promise<HistoricalFortnightSnapshot> {
        const data = await this.getActualPeriodData(userId, houseId, start, end);
    
        return {
            periodKey,
            manualIncomeCents: data.manualIncomeCents,
            estimatedIncomeCents: data.estimatedIncomeCents,
            totalCostCents: data.totalCostCents,
            manualNetCents: data.manualNetCents,
            projectedNetCents: data.projectedNetCents,
            incomeCount: data.incomeCount,
            costCount: data.costCount,
            topCostCategories: data.topCostCategories,
        };
    }

    private getPreviousCompletedWeekRanges(
        currentWeekStart: Date,
        count: number,
    ): Array<{ periodKey: string; start: Date; end: Date }> {
        const ranges: Array<{ periodKey: string; start: Date; end: Date }> = [];
    
        for (let i = count; i >= 1; i -= 1) {
            const start = this.shiftDateByDays(currentWeekStart, -7 * i);
            const end = this.shiftDateByDays(start, 7);
            const endLabel = this.shiftDateByDays(end, -1);
    
            ranges.push({
                periodKey: `${start.toISOString().slice(0, 10)}_to_${endLabel.toISOString().slice(0, 10)}`,
                start,
                end,
            });
        }
    
        return ranges;
    }
    
    private getPreviousCompletedFortnightRanges(
        currentFortnightStart: Date,
        count: number,
    ): Array<{ periodKey: string; start: Date; end: Date }> {
        const ranges: Array<{ periodKey: string; start: Date; end: Date }> = [];
    
        for (let i = count; i >= 1; i -= 1) {
            const start = this.shiftDateByDays(currentFortnightStart, -14 * i);
            const end = this.shiftDateByDays(start, 14);
            const endLabel = this.shiftDateByDays(end, -1);
    
            ranges.push({
                periodKey: `${start.toISOString().slice(0, 10)}_to_${endLabel.toISOString().slice(0, 10)}`,
                start,
                end,
            });
        }
    
        return ranges;
    }

    private async getActualPeriodData(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
    ): Promise<AggregatedPeriodData> {
        const docs = await this.analyticsModel
            .find({
                user: userId,
                house: { $in: [houseId, null] }, // house spending + own income
                day: { $gte: start, $lt: end },
            })
            .sort({ day: 1 })
            .lean();

        return this.aggregateAnalyticsDocs(docs);
    }

    private async getHistoricalMonthSnapshot(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
        monthKey: string,
    ): Promise<HistoricalMonthSnapshot> {
        const data = await this.getActualPeriodData(userId, houseId, start, end);

        return {
            monthKey,
            manualIncomeCents: data.manualIncomeCents,
            estimatedIncomeCents: data.estimatedIncomeCents,
            totalCostCents: data.totalCostCents,
            manualNetCents: data.manualNetCents,
            projectedNetCents: data.projectedNetCents,
            incomeCount: data.incomeCount,
            costCount: data.costCount,
            topCostCategories: data.topCostCategories,
        };
    }

    private aggregateAnalyticsDocs(docs: any[]): AggregatedPeriodData {
        const categoryTotals = new Map<string, number>();

        let manualIncomeCents = 0;
        let estimatedIncomeCents = 0;
        let totalCostCents = 0;
        let incomeCount = 0;
        let costCount = 0;

        for (const doc of docs) {
            manualIncomeCents += this.getIncomeCentsFromAnalyticsDocBySource(doc, "manual");
            estimatedIncomeCents += this.getIncomeCentsFromAnalyticsDocBySource(doc, "estimate");
            totalCostCents += doc.totals?.cost?.amountCents ?? 0;
            incomeCount += doc.totals?.income?.count ?? 0;
            costCount += doc.totals?.cost?.count ?? 0;

            const rawCategories = doc.costByCategory ?? {};
            const entries = rawCategories instanceof Map ? rawCategories.entries() : Object.entries(rawCategories);

            for (const [category, amount] of entries) {
                const current = categoryTotals.get(category) ?? 0;
                categoryTotals.set(category, current + Number(amount ?? 0));
            }
        }

        return {
            manualIncomeCents,
            estimatedIncomeCents,
            totalCostCents,
            manualNetCents: manualIncomeCents - totalCostCents,
            projectedNetCents: manualIncomeCents + estimatedIncomeCents - totalCostCents,
            incomeCount,
            costCount,
            topCostCategories: this.pickTopCategories(categoryTotals, 5),
        };
    }

    private async getVariabilityFromHistory(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
    ): Promise<{ incomeVariability: "low" | "medium" | "high"; costVariability: "low" | "medium" | "high" }> {
        const docs = await this.analyticsModel
            .find({
                user: userId,
                house: { $in: [houseId, null] }, // house spending + own income
                day: { $gte: start, $lt: end },
            })
            .sort({ day: 1 })
            .lean();

        const incomeDaily = docs.map(
            (doc) =>
                this.getIncomeCentsFromAnalyticsDocBySource(doc, "manual") +
                this.getIncomeCentsFromAnalyticsDocBySource(doc, "estimate"),
        );
        const costDaily = docs.map((doc) => doc.totals?.cost?.amountCents ?? 0);

        return {
            incomeVariability: this.getVariabilityLabel(incomeDaily),
            costVariability: this.getVariabilityLabel(costDaily),
        };
    }

    private async getUpcomingBillingCents(
        userId: Types.ObjectId,
        houseId: Types.ObjectId | null,
        start: Date,
        end: Date,
    ): Promise<number> {
        const docs = await this.billingModel
            .find({
                house: { $in: [houseId, null] }, // house bills + personal bills
                paidBy: userId,
                isActive: true,
                nextRunAt: { $gte: start, $lt: end },
                $or: [{ endDate: null }, { endDate: { $gte: start } }],
            })
            .lean();

        return docs.reduce((sum, doc) => sum + (doc.amountCents ?? 0), 0);
    }

    private buildPrompt(input: FinancialInsightsInput): string {
        return `
You are a financial insights assistant for a money tracking app.

Analyze the provided analytics data and return JSON only.
Do not add markdown fences.
Do not invent numbers.
Do not assume facts that are not supported by the data.
Keep the tone practical and concise.

Important rules:
- The weekly, fortnightly, and monthly sections are all current live-period summaries.
- The weekly section includes previous completed weeks for like-for-like weekly comparison.
- The fortnightly section includes previous completed fortnights for like-for-like fortnight comparison.
- The monthly section includes the previous 3 months individually for monthly comparison.
- manualIncomeCents means actual user-recorded income.
- estimatedIncomeCents means expected/projected income and must not be described as already earned.
- totalCostCents is actual cost recorded so far.
- projectedNetCents includes manual and estimated income.
- upcomingBillingCents is future obligation context inside the current live period, not money already spent.
- topCostCategories identifies what is driving the spending.
- Amounts are in cents.
- Use the month keys from context.historyMonthKeys exactly as provided.
- If data is incomplete, say that clearly.

Return JSON with this exact shape:
{
  "weekly": {
    "summary": "string",
    "suggestions": ["string", "string"],
    "warning": "string"
  },
  "fortnightly": {
    "summary": "string",
    "suggestions": ["string", "string"],
    "warning": "string"
  },
  "monthly": {
    "summary": "string",
    "suggestions": ["string", "string"],
    "warning": "string"
  },
  "historicalComparison": {
    "YYYY-MM": "string",
    "YYYY-MM": "string",
    "YYYY-MM": "string"
  },
  "overallObservation": "string"
}

Write the summaries as live current-period insights. Use phrasing like "So far this week", "So far this fortnight", and "So far this month".
For the weekly summary, compare against previousWeeks first and do not directly compare weekly totals against full monthly totals.
For the fortnightly summary, compare against previousFortnights first and do not directly compare fortnight totals against full monthly totals.
For the monthly summary, compare against previousThreeMonths.
Be explicit about the difference between actual earned income and expected income.
You must fill historicalComparison with exactly one short observation for each month listed in context.historyMonthKeys, using those exact month keys.
Do not omit any of the three months, even if one of them has sparse or incomplete data.
Each historicalComparison entry should mention that specific month and summarize its income, cost, and any notable category or data-quality issue.
Mention the top spending categories when they are relevant.
Avoid weak cross-period comparisons like comparing one week directly to a full month unless clearly framed as broad context only.

Analytics input:
${JSON.stringify(input, null, 2)}
`.trim();
    }

    private parseResponse(rawText: string, expectedHistoryMonthKeys: string[]): FinancialInsightsResponse {
        const cleaned = rawText
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/i, "")
            .replace(/```$/i, "")
            .trim();

        let parsed: unknown;

        try {
            parsed = JSON.parse(cleaned);
        } catch {
            throw new Error(`Gemini returned invalid JSON: ${cleaned}`);
        }

        if (!this.isFinancialInsightsResponse(parsed, expectedHistoryMonthKeys)) {
            throw new Error("Gemini returned JSON in an unexpected shape");
        }

        return parsed;
    }

    private isFinancialInsightsResponse(
        value: unknown,
        expectedHistoryMonthKeys: string[] = [],
    ): value is FinancialInsightsResponse {
        if (!value || typeof value !== "object") {
            return false;
        }

        const candidate = value as Record<string, unknown>;

        return (
            this.isPeriodInsight(candidate.weekly) &&
            this.isPeriodInsight(candidate.fortnightly) &&
            this.isPeriodInsight(candidate.monthly) &&
            this.isHistoricalComparison(candidate.historicalComparison, expectedHistoryMonthKeys) &&
            typeof candidate.overallObservation === "string"
        );
    }

    private isHistoricalComparison(
        value: unknown,
        expectedKeys: string[] = [],
    ): value is Record<string, string> {
        if (!value || typeof value !== "object" || Array.isArray(value)) {
            return false;
        }

        const record = value as Record<string, unknown>;
        const keys = Object.keys(record);

        if (!keys.every((key) => typeof record[key] === "string")) {
            return false;
        }

        if (expectedKeys.length === 0) {
            return true;
        }

        if (keys.length !== expectedKeys.length) {
            return false;
        }

        const sortedActual = [...keys].sort();
        const sortedExpected = [...expectedKeys].sort();

        return sortedActual.every((key, index) => key === sortedExpected[index]);
    }

    private isPeriodInsight(value: unknown): value is PeriodInsight {
        if (!value || typeof value !== "object") {
            return false;
        }

        const candidate = value as Record<string, unknown>;

        return (
            typeof candidate.summary === "string" &&
            Array.isArray(candidate.suggestions) &&
            candidate.suggestions.every((item) => typeof item === "string") &&
            typeof candidate.warning === "string"
        );
    }

    private toObjectId(value: string, fieldName: string): Types.ObjectId {
        if (!Types.ObjectId.isValid(value)) {
            throw new Error(`${fieldName} is not a valid ObjectId`);
        }

        return new Types.ObjectId(value);
    }

    private getCurrentWeekRange(asOfDate: Date): { start: Date; end: Date } {
        const day = this.startOfUtcDay(asOfDate);
        const weekday = day.getUTCDay();
        const mondayOffset = (weekday + 6) % 7;
        const start = this.shiftDateByDays(day, -mondayOffset);
        const end = this.shiftDateByDays(start, 7);
        return { start, end };
    }

    private getRollingFortnightRange(asOfDate: Date): { start: Date; end: Date } {
        const end = this.startOfUtcDay(this.shiftDateByDays(asOfDate, 1));
        const start = this.shiftDateByDays(end, -14);
        return { start, end };
    }

    private getCurrentMonthRange(asOfDate: Date): { start: Date; end: Date } {
        const start = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth(), 1));
        const end = new Date(Date.UTC(asOfDate.getUTCFullYear(), asOfDate.getUTCMonth() + 1, 1));
        return { start, end };
    }

    private getPreviousThreeMonthRanges(asOfDate: Date): Array<{ monthKey: string; start: Date; end: Date }> {
        const currentMonthStart = this.getCurrentMonthRange(asOfDate).start;
        const ranges: Array<{ monthKey: string; start: Date; end: Date }> = [];

        for (let i = 3; i >= 1; i -= 1) {
            const start = new Date(
                Date.UTC(currentMonthStart.getUTCFullYear(), currentMonthStart.getUTCMonth() - i, 1),
            );
            const end = new Date(
                Date.UTC(currentMonthStart.getUTCFullYear(), currentMonthStart.getUTCMonth() - i + 1, 1),
            );
            ranges.push({
                monthKey: `${start.getUTCFullYear()}-${String(start.getUTCMonth() + 1).padStart(2, "0")}`,
                start,
                end,
            });
        }

        return ranges;
    }

    private getElapsedDaysInRange(start: Date, end: Date, asOfDate: Date): number {
        const today = this.startOfUtcDay(asOfDate);
        const elapsedExclusive = this.shiftDateByDays(today, 1);
        const clampedEnd = elapsedExclusive < end ? elapsedExclusive : end;

        if (clampedEnd <= start) {
            return 0;
        }

        return Math.floor((clampedEnd.getTime() - start.getTime()) / 86_400_000);
    }

    private getRangeDayCount(start: Date, end: Date): number {
        return Math.max(0, Math.floor((end.getTime() - start.getTime()) / 86_400_000));
    }

    private startOfUtcDay(date: Date): Date {
        return new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
    }

    private shiftDateByDays(date: Date, days: number): Date {
        const shifted = new Date(date);
        shifted.setUTCDate(shifted.getUTCDate() + days);
        return shifted;
    }

    private pickTopCategories(categories: Map<string, number>, limit: number): Record<string, number> {
        return Object.fromEntries(
            Array.from(categories.entries())
                .sort((a, b) => b[1] - a[1])
                .slice(0, limit),
        );
    }

    private getIncomeCentsFromAnalyticsDocBySource(doc: any, source: "manual" | "estimate"): number {
        const rawIncomeBySource = doc?.incomeBySource ?? {};

        if (rawIncomeBySource instanceof Map) {
            return Number(rawIncomeBySource.get(source) ?? 0);
        }

        return Number(rawIncomeBySource?.[source] ?? 0);
    }

    private getVariabilityLabel(values: number[]): "low" | "medium" | "high" {
        if (values.length === 0) {
            return "low";
        }

        const mean = values.reduce((sum, value) => sum + value, 0) / values.length;

        if (mean === 0) {
            return "low";
        }

        const variance =
            values.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / values.length;
        const standardDeviation = Math.sqrt(variance);
        const coefficientOfVariation = standardDeviation / Math.abs(mean);

        if (coefficientOfVariation < 0.35) {
            return "low";
        }

        if (coefficientOfVariation < 0.75) {
            return "medium";
        }

        return "high";
    }
}