import { ModelDefinition } from "@nestjs/mongoose";
import { House, HouseSchema } from "src/modules/house/house.model";
import { User, UserSchema } from "src/modules/users/user/users.model";
import { CostSchema } from "src/modules/cost/cost.model";
import { BalanceSchema } from "src/modules/balance/balance.model";
import { VerificationSchema } from "src/modules/verification/verification.model";
import { PasswordResetSchema } from "src/modules/verification/password-reset.model";
import { HouseJoinRequestSchema } from "src/modules/house/house-join-request.model";
import { BillingSchema } from "src/modules/billing/billing.model";
import { IncomeSchema } from "src/modules/income/income.model";
import { UserAnalyticsSchema } from "src/modules/user-analytics/user-analytics.model";
import { SettlementSchema } from "src/modules/settlement/settlement.model";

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

	'Verification': {
		name: 'Verification',
		schema: VerificationSchema
	},

	'PasswordReset': {
		name: 'PasswordReset',
		schema: PasswordResetSchema
	},

	'HouseJoinRequest': {
		name: 'HouseJoinRequest',
		schema: HouseJoinRequestSchema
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