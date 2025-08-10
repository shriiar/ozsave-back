import { Injectable } from '@nestjs/common';
import * as moment from 'moment-timezone';
import mongoose, { Model, Types } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { SingleCost } from '../single-cost.model';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { AddSingleCostDto, EditSingleCostDto } from '../single-cost.validation';
import { IUser } from 'src/modules/users/user/users.interface';
import { COLLECTIONS } from 'src/common/config/consts';
import { ItemCost } from 'src/modules/item-cost/item-cost.model';
import { CommonService } from 'src/common/services/common.service';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';

@Injectable()
export class SingleCostService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(SingleCost.name) private readonly singleCostModel: Model<SingleCost>,
        @InjectModel(ItemCost.name) private readonly itemCostModel: Model<ItemCost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly commonService: CommonService,
    ) { }

    async getSingleCost(page: number, limit: number, filter: any, user: IUser) {

        page = page || 1;
        limit = limit || 10;
        const skip = (page - 1) * limit;

        let { from, to, sortBy, sortOrder } = filter;

        // If from and to are provided, parse them; otherwise default to today
        if (from) from = moment.tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE).startOf('day').toDate();
        if (to) to = moment.tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE).endOf('day').toDate();

        const today = moment(DEFAULT_TIMEZONE);

        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        if (from) {
            searchCond.push({ createdAt: { $gte: from } });
        }
        if (to) {
            searchCond.push({ createdAt: { $lte: to } });
        }

        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
                house: new Types.ObjectId(user.house),
            }
        };

        const lookupStage = [
            {
                $lookup: {
                    from: COLLECTIONS.itemCosts,
                    localField: "items",
                    foreignField: "_id",
                    as: "items"
                }
            },
            {
                $addFields: {
                    totalPrice: {
                        $sum: "$items.totalPrice"
                    }
                }
            }
        ];

        const [res] = await this.singleCostModel.aggregate([
            matchStage,
            ...lookupStage,
            {
                $project: {
                    _id: 1,
                    storeName: 1,
                    notes: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    totalPrice: 1,
                }
            },
            {
                $facet: {
                    data: [
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit }
                    ],
                    total: [
                        { $count: "total" }
                    ]
                }
            }
        ]);

        console.log(res);
        return res;
    }

    // add single cost
    async addSingleCost(body: AddSingleCostDto, user: IUser): Promise<void> {

        // categorized if false then change quantity of item to 1, as we are expecting only 1 item
        if (!body.categorized) {
            body = await this.changeQuantity(body);
        }

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            // checks for user and house 
            const [res] = await this.userModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(user._id),
                        house: new Types.ObjectId(user.house),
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
                                            { $eq: ['$_id', new Types.ObjectId(user?.house)] },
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

            // generate new ObjectId as singleCost for itemCost
            const newSingleCostId = new mongoose.Types.ObjectId();

            const itemCostEntries = body.items.map(item => ({
                name: item.name,
                price: item.price,
                quantity: item.quantity,
                totalPrice: parseFloat((item.price * item.quantity).toFixed(2)),
                paidBy: new Types.ObjectId(user._id),
                singleCost: newSingleCostId,
                user: new Types.ObjectId(user._id),
                house: new Types.ObjectId(user.house),
            }));
            const insertedItemCosts = await this.itemCostModel.insertMany(itemCostEntries, { session });

            const itemCostIds = insertedItemCosts.map(item => item._id);

            const newSingleCost = new this.singleCostModel({
                ...body,
                _id: newSingleCostId,
                items: itemCostIds,
                user: new mongoose.Types.ObjectId(user._id),
                house: new mongoose.Types.ObjectId(user.house),
                paidBy: new Types.ObjectId(user._id),
            });
            await newSingleCost.save({ session });

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();
        }
        catch (error) {
            // Rollback the transaction in case of an error
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    }

    // edit single cost
    async editSingleCost(costId: string, body: EditSingleCostDto, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            const [res] = await this.singleCostModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(costId),
                        user: user.role === 'user' ? new Types.ObjectId(user._id) : { $exists: true },
                        house: new Types.ObjectId(user.house),
                    },
                },
                {
                    $project: {
                        _id: 1,
                        storeName: 1,
                        notes: 1,
                    },
                },
            ]);
            if (!res) {
                throw new Error("Invalid request");
            }

            const updateDto: any = this.commonService.buildUpdateFields<EditSingleCostDto>(body, res);
            if (!updateDto) throw new Error("No fields to update");

            await this.singleCostModel.updateOne(
                { _id: new Types.ObjectId(costId) },
                {
                    $set: {
                        ...updateDto,
                        updatedAt: new Date(),
                    },
                },
                { session }
            );

            // Commit the transaction
            await session.commitTransaction();
        }
        catch (error) {
            await session.abortTransaction();
            throw error;
        }
        finally {
            session.endSession();
        }
    }

    // delete single cost
    // the user who added the single cost can delete it
    // if the user is admin, he can delete any single cost
    async deleteSingleCost(costId: string, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {

            // start transaction
            session.startTransaction();

            // checks for user and house 
            const [res] = await this.singleCostModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(costId),
                        user: user.role === 'user' ? new Types.ObjectId(user._id) : { $exists: true },
                        house: new Types.ObjectId(user.house),
                    },
                },
                {
                    $project: {
                        _id: 1,
                    },
                },
            ]);
            if (!res) {
                throw new Error("Invalid request");
            }

            // delete single cost
            await this.singleCostModel.deleteOne({
                _id: new Types.ObjectId(costId),
                house: new Types.ObjectId(user.house)
            }, { session });

            // delete item costs
            await this.itemCostModel.deleteMany({
                singleCost: new Types.ObjectId(costId),
                house: new Types.ObjectId(user.house)
            }, { session });

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();
        }
        catch (error) {
            // Rollback the transaction in case of an error
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    }

    // change quantity of item in single cost if categorized is false
    changeQuantity(body: AddSingleCostDto): Promise<AddSingleCostDto> {
        return Promise.resolve({
            ...body,
            items: body.items.map(item => ({
                ...item,
                name: "Uncategorized Item",
                quantity: 1,
            })),
        });
    }
}
