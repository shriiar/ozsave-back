import { ModelDefinition } from "@nestjs/mongoose";
import { House, HouseSchema } from "src/modules/house/house.model";
import { User, UserSchema } from "src/modules/users/user/users.model";
import { CostSchema } from "src/modules/cost/cost.model";
import { BalanceSchema } from "src/modules/balance/balance.model";
import { HouseJoinRequestSchema } from "src/modules/house/house-join-request.model";
import { BillingSchema } from "src/modules/billing/billing.model";
import { IncomeSchema } from "src/modules/income/income.model";
import { PaySchema } from "src/modules/income/pay.model";
import { UserAnalyticsSchema } from "src/modules/user-analytics/user-analytics.model";
import { SettlementSchema } from "src/modules/settlement/settlement.model";
import { AiUsageSchema } from "src/modules/plans/ai-usage.model";
import { GoalSchema } from "src/modules/goals/goal.model";
import { SpendingPatternNote, SpendingPatternNoteSchema } from "src/modules/spending-pattern/spending-pattern-note.model";

const models = {
	'User': {
		name: User.name,
		schema: UserSchema,
	},

	'House': {
		name: House.name,
		schema: HouseSchema,
	},

	'Cost': {
		name: 'Cost',
		schema: CostSchema
	},

	'Income': {
		name: 'Income',
		schema: IncomeSchema
	},

	'Pay': {
		name: 'Pay',
		schema: PaySchema
	},

	'Goal': {
		name: 'Goal',
		schema: GoalSchema
	},

	'SpendingPatternNote': {
		name: SpendingPatternNote.name,
		schema: SpendingPatternNoteSchema
	},

	'Billing': {
		name: 'Billing',
		schema: BillingSchema
	},

	'Balance': {
		name: 'Balance',
		schema: BalanceSchema
	},

	'Settlement': {
		name: 'Settlement',
		schema: SettlementSchema
	},

	'UserAnalytics': {
		name: 'UserAnalytics',
		schema: UserAnalyticsSchema
	},

	'HouseJoinRequest': {
		name: 'HouseJoinRequest',
		schema: HouseJoinRequestSchema
	},

	'AiUsage': {
		name: 'AiUsage',
		schema: AiUsageSchema
	}
}

export const getAllSchema = (): ModelDefinition[] => {
	return Object.keys(models).map(model => {
		return {
			name: models[model].name,
			schema: models[model].schema
		}
	})
}