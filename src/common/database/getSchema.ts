import { ModelDefinition } from "@nestjs/mongoose";
import { House, HouseSchema } from "src/modules/house/house.model";
import { User, UserSchema } from "src/modules/users/user/users.model";
import { CostSchema } from "src/modules/cost/cost.model";
import { BalanceSchema } from "src/modules/balance/balance.model";
import { AnalyticsSchema } from "src/modules/analytics/analytics.model";
import { VerificationSchema } from "src/modules/verification/verification.model";
import { BillingSchema } from "src/modules/billing/billing.model";
import { IncomeSchema } from "src/modules/income/income.model";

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

	'Analytics': {
		name: 'Analytics',
		schema: AnalyticsSchema
	},

	'Verification': {
		name: 'Verification',
		schema: VerificationSchema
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