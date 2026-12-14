import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from '../users.model';
import mongoose, { Model, Types } from 'mongoose';
import { isIn } from 'class-validator';
import { IFullUser, IUser } from '../users.interface';
import { House } from 'src/modules/house/house.model';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { exitChecklist, ExitStep, prepareMemberExit } from 'src/modules/house/services/house-exit.helper';
import { COLLECTIONS, REFERENCE } from 'src/common/config/consts';
import { CLIENT_RENEG_LIMIT } from 'tls';

@Injectable()
export class UsersService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		@InjectModel(House.name) private readonly houseModel: Model<House>,
		@InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
		@InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
		@InjectConnection() private readonly connection: mongoose.Connection,
	) { }

	// get current user profile
// users.service.ts
async getProfile(user: IFullUser) {
	const populatedUser = await this.userModel
	  .findById(user._id)
	  .select("-__v -password") // old accounts may still hold a password hash from before sign-in moved to Google and Apple
	  .populate({
		path: "house",
		populate: {
		  path: "members",
		  select: "name email", // add whatever else you need
		},
	  })
	  .lean();
  
	return populatedUser;
  }

	/**
	 * Everything that has to happen before this person can leave their house, all at once, so the app
	 * can show one checklist instead of refusing one reason at a time. Each step says whether it's done.
	 *  - settle: owes or is owed money (one line per person)
	 *  - bills:  running bills someone else pays that are split with only them
	 *  - admin:  they're the admin and others are in the house, so they hand it over first
	 * `aloneAdmin` means leaving deletes the house (nobody to hand it to).
	 */
	async leaveCheck(user: IUser) {
		const me = await this.userModel.findById(user._id).select({ house: 1 }).lean();
		if (!me?.house) return { inHouse: false, canLeave: true, aloneAdmin: false, houseName: null, steps: [], billsGoing: [] };

		const house = await this.houseModel.findById(me.house).select({ name: 1, admin: 1, members: 1 }).lean();
		if (!house) return { inHouse: false, canLeave: true, aloneAdmin: false, houseName: null, steps: [], billsGoing: [] };

		const myId = new Types.ObjectId(String(user._id));
		const isAdmin = !!house.admin && myId.equals(house.admin);
		const others = (house.members ?? []).filter((m) => !myId.equals(m));
		const aloneAdmin = isAdmin && others.length === 0;

		const steps: ExitStep[] = [];
		let billsGoing: string[] = [];

		// Alone in the house there's nobody to settle with or hand bills to; leaving deletes the house
		if (!aloneAdmin) {
			const list = await exitChecklist({
				balanceModel: this.balanceModel,
				billingModel: this.billingModel,
				houseId: house._id,
				memberId: myId,
				name: null,
			});
			steps.push(...list.steps);
			billsGoing = list.billsGoing;
		}
		if (isAdmin && others.length) {
			steps.push({ key: 'admin', done: false, title: 'Make someone else the admin', items: [] });
		}

		return {
			inHouse: true,
			houseName: house.name,
			aloneAdmin,
			canLeave: steps.every((st) => st.done),
			steps,
			billsGoing,
		};
	}

	// leave house
	async leaveHouse(user: IUser, confirmBills = false) {

		// Start a session
		const session = await this.connection.startSession();
		try {

			// start transaction
			session.startTransaction();

			const [res] = await this.userModel.aggregate([
				{
					$match: {
						_id: new Types.ObjectId(user._id),
						house: new Types.ObjectId(user.house),
					}
				},
				{
					$lookup: {
						from: COLLECTIONS.houses,
						let: { houseId: '$house' },
						pipeline: [
							{
								$match: {
									$expr: {
										$and: [
											{ $eq: ['$_id', '$$houseId'] },
										],
									},
								},
							},
						],
						as: 'house',
					},
				},
				{
					$project: {
						_id: 1,
						house: { $arrayElemAt: ['$house', 0] },
					},
				},

			])
			if (!res) {
				throw new Error("Invalid request");
			}

			// same rules as being removed: settle up and sort out bills first, then off running bill splits
			await prepareMemberExit({
				balanceModel: this.balanceModel,
				billingModel: this.billingModel,
				houseId: user.house,
				memberId: user._id,
				name: null,
				session,
			});

			// update user
			await this.userModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(user._id) },
				{
					$set: { house: null }
				},
				{ session }
			);

			// update house
			await this.houseModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(user.house) },
				{
					$pull: { members: new mongoose.Types.ObjectId(user._id) }
				},
				{ session }
			);

			// Commit the transaction
			await session.commitTransaction();
			session.endSession();
		}
		catch (error) {
			// Rollback the transaction in case of error
			await session.abortTransaction();
			throw error;
		}
	}

	// common user functions
	async findFullUserById(id: string): Promise<User | undefined> {
		return this.userModel.findById(id).select('-__v -password');
	}
}
