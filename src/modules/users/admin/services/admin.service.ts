import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { House } from 'src/modules/house/house.model';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { prepareMemberExit } from 'src/modules/house/services/house-exit.helper';
import { User } from '../../user/users.model';
import { IUser } from '../../user/users.interface';
import { COLLECTIONS } from 'src/common/config/consts';
import envConfig from 'src/common/config/envConfig';

@Injectable()
export class AdminService {

    constructor(
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    // search user by name or email
    async searchUserByNameOrEmail(search: string, admin: IUser): Promise<Partial<User>[]> {
        if (!admin.house) {
          throw new Error("Invalid request");
        }
      
        const houseId = new Types.ObjectId(admin.house);
      
        const res = await this.userModel.find(
          {
            role: 'user',
      
            // Don't show the admin themselves
            _id: { $ne: new Types.ObjectId(admin._id) },
      
            // Must match name OR email
            $or: [
              { name: { $regex: search, $options: 'i' } },
              { email: { $regex: search, $options: 'i' } }
            ],
      
            // User must NOT already belong to this house
            house: { $ne: houseId },
      
            // User must NOT already be invited to this house
            houseInvitations: { $ne: houseId }
          },
          {
            name: 1,
            email: 1,
            house: 1,
            _id: 1,
          }
        ).lean();
      
        return res;
      }
    
    // get invited users
    async getInvitedUsers(user: IUser) {
        if (!user.house) {
          throw new Error("Invalid request");
        }
      
        const houseId = new Types.ObjectId(user.house);
      
        const users = await this.userModel
          .find({ houseInvitations: houseId })
          .select("name email")
          .lean();
      
        return users;
      }

    // send house invitation
    async sendHouseInvitation(userId: string, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            // admin can not invite himself
            if (userId === user._id.toString()) {
                throw new Error("Admin can not invite himself");
            }

            // check if user is already in a house
            const invitedUser = await this.userModel.findById(userId).session(session);

            // check if user is already exist
            if (!invitedUser) {
                throw new Error("User not found");
            }

            if (invitedUser?.house) {
                throw new Error("User already in a house");
            }

            // check if house exists
            const house = await this.houseModel.findById(user.house).session(session);
            if (!house) {
                throw new Error("House not found");
            }

            // check if user is already invited to the house
            const isAlreadyInvited = invitedUser?.houseInvitations.some(invite => invite?.toString() === house._id.toString());
            if (isAlreadyInvited) {
                throw new Error("User already invited to the house");
            }

            // update user to house invitations
            await this.userModel.updateOne(
                { _id: new mongoose.Types.ObjectId(userId) },
                {
                    $push: { houseInvitations: house._id },
                },
                { session }
            );

            // update house invitations
            await this.houseModel.updateOne(
                { _id: new mongoose.Types.ObjectId(user.house) },
                {
                    $push: { memberInvitations: new mongoose.Types.ObjectId(userId) },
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

    // remove house invitation
    async removeHouseInvitation(userId: string, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {

            // start transaction
            session.startTransaction();

            // check if user is already in a house
            const invitedUser = await this.userModel.findById(userId).session(session);

            // check if user is already exist
            if (!invitedUser) {
                throw new Error("User not found");
            }

            // check if house exists
            const house = await this.houseModel.findById(user.house).session(session);
            if (!house) {
                throw new Error("House not found");
            }

            // update user to house invitations
            await this.userModel.updateOne(
                { _id: new mongoose.Types.ObjectId(userId) },
                {
                    $pull: { houseInvitations: house._id },
                },
                { session }
            );

            // update house invitations
            await this.houseModel.updateOne(
                { _id: new mongoose.Types.ObjectId(user.house) },
                {
                    $pull: { memberInvitations: new mongoose.Types.ObjectId(userId) },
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

    // remove user from house
    async removeUser(userId: string, user: IUser, confirmBills = false) {

        // Start a session
        const session = await this.connection.startSession();
        try {

            // start transaction
            session.startTransaction();

            // the admin can't remove themselves (that would leave the house with an admin who isn't a member);
            // they hand admin over first, then leave
            if (userId === user._id.toString()) {
                throw new Error("Admin can not remove himself");
            }

            const member = await this.userModel.findById(userId).session(session);

            // check if user is already exist
            if (!member) {
                throw new Error("Member not found");
            }

            // only someone in the admin's own house can be removed
            if (!member.house || member.house.toString() !== user.house?.toString()) {
                throw new Error("Member not found");
            }

            // check if house exists
            const house = await this.houseModel.findById(user.house).session(session);
            if (!house) {
                throw new Error("House not found");
            }

            const memberId = new mongoose.Types.ObjectId(userId);

            // money settled, no running bill left without a payer; then off every running bill's split
            await prepareMemberExit({
                balanceModel: this.balanceModel,
                billingModel: this.billingModel,
                houseId: user.house,
                memberId,
                name: member.name,
                session,
                confirmBills,
            });

            // update user
            await this.userModel.updateOne(
                { _id: memberId },
                {
                    $set: {
                        house: null,
                        role: 'user', // default role
                    }
                },
                { session }
            );

            // update house
            await this.houseModel.updateOne(
                { _id: new mongoose.Types.ObjectId(user.house) },
                {
                    $pull: { members: new mongoose.Types.ObjectId(userId) },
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

    // hand over control
    async handoverControl(userId: string, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {

            // start transaction
            session.startTransaction();

            // admin can not handover control to himself
            if (userId === user._id.toString()) {
                throw new Error("Admin can not handover control to himself");
            }

            const [res] = await this.userModel.aggregate([
                {
                    $match: {
                        _id: new mongoose.Types.ObjectId(userId),
                        house: new mongoose.Types.ObjectId(user.house),
                    },
                },
                {
                    $lookup: {
                        from: COLLECTIONS.houses,
                        let: { houseId: '$house', userId: '$_id' },
                        pipeline: [
                            {
                                $match: {
                                    $expr: {
                                        $and: [
                                            { $eq: ['$_id', '$$houseId'] },
                                            { $in: ['$$userId', '$members'] },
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

            // update current admin
            await this.userModel.updateOne(
                { _id: new mongoose.Types.ObjectId(user._id) },
                {
                    $set: {
                        role: 'user',
                    }
                },
                { session }
            );

            // update user
            await this.userModel.updateOne(
                { _id: new mongoose.Types.ObjectId(userId) },
                {
                    $set: {
                        role: 'admin',
                    }
                },
                { session }
            );

            // update house
            await this.houseModel.updateOne(
                { _id: new mongoose.Types.ObjectId(user.house) },
                {
                    $set: { admin: new mongoose.Types.ObjectId(userId) },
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

    // drop collection
    async dropCollections() {

        return;

        const collectionsToDrop = [
            COLLECTIONS.analytics,
            COLLECTIONS.balances,
            COLLECTIONS.billing,
            COLLECTIONS.costs,
            COLLECTIONS.houses,
            COLLECTIONS.settlements,
            COLLECTIONS.userAnalytics,
            COLLECTIONS.users,
            COLLECTIONS.verifications,
        ];

        const { MongoClient } = require('mongodb');
        const uri = envConfig().DATABASE_HOST;
        const client = new MongoClient(uri);

        try {
            await client.connect();
            const database = client.db(envConfig().DATABASE_NAME); // Replace with your database name
            const collections = await database.listCollections().toArray();

            for (const colName of collectionsToDrop) {
                const exists = collections.some(c => c.name === colName);
                if (exists) {
                    console.log(`🚨 Dropping collection: ${colName}`);
                    await database.dropCollection(colName);
                } else {
                    console.log(`✅ Collection does not exist: ${colName}`);
                }
            }

        } finally {
            await client.close();
        }
    }
}
