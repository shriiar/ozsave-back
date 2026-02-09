import { Billing } from "src/modules/billing/billing.model"
import { UserAnalytics } from "src/modules/user-analytics/user-analytics.model"

export const COLLECTIONS = {
	users: 'users',
	houses: 'houses',
	costs: 'costs',
	balances: 'balances',
	billing: 'billing',
	settlements: 'settlements',
	houseCosts: 'housecosts',
	singleCosts: 'singlecosts',
	itemCosts: 'itemcosts',
	totalCosts: 'totalcosts',
	verifications: 'verifications',
	analytics: 'analytics',
	userAnalytics: 'useranalytics',
}

export const REFERENCE = {
	user: 'user',
	houseInvitations: 'houseInvitations',
	house: 'house',
	cost: 'cost',
	balance: 'balance',
	houseCost: 'houseCost',
	singleCost: 'singleCost',
	itemCost: 'itemCost',
	totalCost: 'totalCost',
	verification: 'verification',
	analytics: 'analytics',
}