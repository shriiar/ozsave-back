import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from '../users.model';
import mongoose, { Model, Types } from 'mongoose';
import { isIn } from 'class-validator';
import { IFullUser, IUser } from '../users.interface';
import { House } from 'src/modules/house/house.model';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { prepareMemberExit } from 'src/modules/house/services/house-exit.helper';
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
	  .select("-password")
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

	// get house invitations
	async getHouseInvitations(user: IUser) {
		const res = await this.userModel
		  .findById(user._id)
		  .select("houseInvitations")
		  .populate({
			path: "houseInvitations",
			select: "_id name createdAt",
		  })
		  .lean();
	  
		return res?.houseInvitations || [];
	  }

	// accept invitations
	async acceptInvitation(house: string, user: IUser) {

		// Start a session
		const session = await this.connection.startSession();
		try {

			// start transaction
			session.startTransaction();

			// check if user is already in a house
			if (user?.house) {
				throw new Error("User already in a house");
			}

			const [res] = await this.userModel.aggregate([
				{
					$match: {
						_id: new Types.ObjectId(user._id),
						houseInvitations: {
							$in: [new Types.ObjectId(house)],
						},
					},
				},
				{
					$lookup: {
						from: COLLECTIONS.houses,
						let: { invitedHouseIds: '$houseInvitations' },
						pipeline: [
							{
								$match: {
									$expr: {
										$and: [
											{ $in: ['$_id', '$$invitedHouseIds'] },
											{ $eq: ['$_id', new Types.ObjectId(house)] },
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
						_id: 0,
						house: { $arrayElemAt: ['$house', 0] },
					},
				},
			]);
			if (!res) {
				throw new Error("Invalid request");
			}

			// update user to house invitations
			await this.userModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(user._id) },
				{
					$pull: { houseInvitations: new mongoose.Types.ObjectId(house) },
					$set: { house: new mongoose.Types.ObjectId(house) }
				},
				{ session }
			);

			// update house invitations
			await this.houseModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(house) },
				{
					$pull: { memberInvitations: new mongoose.Types.ObjectId(user._id) },
					$push: { members: new mongoose.Types.ObjectId(user._id) }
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

	// reject invitations
	async declineInvitation(house: string, user: IUser) {

		// Start a session
		const session = await this.connection.startSession();
		try {

			// start transaction
			session.startTransaction();

			const [res] = await this.userModel.aggregate([
				{
					$match: {
						_id: new Types.ObjectId(user._id),
						houseInvitations: {
							$in: [new Types.ObjectId(house)],
						},
					},
				},
				{
					$lookup: {
						from: COLLECTIONS.houses,
						let: { invitedHouseIds: '$houseInvitations' },
						pipeline: [
							{
								$match: {
									$expr: {
										$and: [
											{ $in: ['$_id', '$$invitedHouseIds'] },
											{ $eq: ['$_id', new Types.ObjectId(house)] },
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
			]);
			if (!res) {
				throw new Error("Invalid request");
			}

			await this.userModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(user._id) },
				{
					$pull: { houseInvitations: new mongoose.Types.ObjectId(house) }
				},
				{ session }
			);

			await this.houseModel.updateOne(
				{ _id: new mongoose.Types.ObjectId(house) },
				{
					$pull: { memberInvitations: new mongoose.Types.ObjectId(user._id) }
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
				confirmBills,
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
