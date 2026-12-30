import { ConflictException, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { House } from 'src/modules/house/house.model';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { exitChecklist, prepareMemberExit } from 'src/modules/house/services/house-exit.helper';
import { User } from '../../user/users.model';
import { IUser } from '../../user/users.interface';
import { COLLECTIONS } from 'src/common/config/consts';
import envConfig from 'src/common/config/envConfig';
import { NotificationService } from 'src/modules/notification/services/notification.service';

@Injectable()
export class AdminService {

    constructor(
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly notify: NotificationService,
    ) { }

    // remove user from house
    /** What still has to happen before the admin can remove this member, every step at once. */
    async removeCheck(userId: string, user: IUser) {
        const admin = await this.userModel.findById(user._id).select({ house: 1 }).lean();
        const member = await this.userModel.findById(userId).select({ name: 1, house: 1 }).lean();
        if (!admin?.house || !member?.house || !member.house.equals(admin.house) || String(member._id) === String(user._id)) {
            throw new Error('Member not found');
        }
        const name = String(member.name || 'This member').split(' ')[0];
        const { steps, billsGoing, toLoans, loansSplit } = await exitChecklist({
            balanceModel: this.balanceModel,
            billingModel: this.billingModel,
            houseId: admin.house,
            memberId: member._id,
            name,
            viewerId: user._id,
        });
        return { name: member.name, canRemove: steps.every((st) => st.done), steps, billsGoing, toLoans, loansSplit };
    }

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

            // no running bill left without a payer; money owed becomes loans; then off every running bill's split
            const news = await prepareMemberExit({
                balanceModel: this.balanceModel,
                billingModel: this.billingModel,
                houseId: user.house,
                memberId,
                name: member.name,
                session,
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

            // The person removed, and housemates whose money or loans with them became loans, hear about it
            if (news.length) {
                const houseName = String(house.name ?? '').trim() || 'the house';
                this.notify.removedWithLoans(memberId, houseName, news);
                this.notify.houseExitLoans(news, { _id: String(memberId), name: String(member.name ?? '') } as any, houseName, true);
            }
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

    /**
     * The admin leaves a house they're alone in. With nobody to hand it to, the house goes, along with
     * everything filed under it (costs, bills, payments, balances, stats). Incomes are the person's own and
     * stay. Their account stays;
     * they land on the "no house" screen and can start or join another.
     * Without `confirm` this throws 409 saying what will be deleted, so the app can ask first.
     * With other members it refuses: make someone else the admin first.
     */
    async leaveAndDeleteHouse(user: IUser, confirm = false) {
        if (!user.house) throw new Error("You're not in a house.");
        const houseId = new Types.ObjectId(user.house);
        const me = new Types.ObjectId(user._id);

        const house = await this.houseModel.findById(houseId).lean();
        if (!house || !house.admin?.equals(me)) throw new Error("Invalid request");
        const others = (house.members ?? []).filter((m) => !m.equals(me));
        if (others.length) {
            throw new Error("Make someone else the admin first. Then you can leave.");
        }

        // Everything filed under this house, from every model that has a `house` field
        const models = Object.values(this.connection.models).filter(
            (m) => m.modelName !== User.name && m.modelName !== House.name && m.schema.path('house'),
        );

        if (!confirm) {
            throw new ConflictException(
                `You're the only member of ${house.name}. Leaving deletes the house and everything in it: ` +
                `all its shared costs, bills and payments. Your incomes and your own costs and bills stay with you. This can't be undone.`,
            );
        }

        const session = await this.connection.startSession();
        try {
            session.startTransaction();
            for (const m of models) {
                await m.deleteMany({ house: houseId }, { session });
            }
            // nobody can accept an invite to a house that's gone
            await this.userModel.updateMany({ houseInvitations: houseId }, { $pull: { houseInvitations: houseId } }, { session });
            await this.userModel.updateOne({ _id: me }, { $set: { house: null, role: 'user' } }, { session });
            await this.houseModel.deleteOne({ _id: houseId }, { session });
            await session.commitTransaction();
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }
}
