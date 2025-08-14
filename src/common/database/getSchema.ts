import { ModelDefinition } from "@nestjs/mongoose";
import { House, HouseSchema } from "src/modules/house/house.model";
import { User, UserSchema } from "src/modules/users/user/users.model";
import { CostSchema } from "src/modules/cost/cost.model";
import { BalanceSchema } from "src/modules/balance/balance.model";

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

	'Balance': {
		name: 'Balance',
		schema: BalanceSchema
	},
}

export const getAllSchema = (): ModelDefinition[] => {
	return Object.keys(models).map(model => {
		return {
			name: models[model].name,
			schema: models[model].schema
		}
	})
}