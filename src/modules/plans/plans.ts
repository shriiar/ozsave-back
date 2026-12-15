// What each plan gets. Everyone is on Free for now; nothing is sold yet.
// To change a limit, change it here: the app reads it from GET /plan.

export const PLAN_IDS = ['free'] as const;
export type PlanId = (typeof PLAN_IDS)[number];

export const DEFAULT_PLAN: PlanId = 'free';

export type PlanLimits = {
	name: string;
	/** Receipt scans a person can do each day (Australia/Melbourne days) */
	receiptScansPerDay: number;
};

export const PLANS: Record<PlanId, PlanLimits> = {
	free: {
		name: 'Free',
		receiptScansPerDay: 3,
	},
};

/** Unknown or missing plans count as Free */
export const planOf = (plan?: string | null): PlanId =>
	(PLAN_IDS as readonly string[]).includes(plan ?? '') ? (plan as PlanId) : DEFAULT_PLAN;

/** Things that use up a daily allowance */
export const AI_FEATURE = {
	receiptScan: 'receipt-scan',
} as const;
