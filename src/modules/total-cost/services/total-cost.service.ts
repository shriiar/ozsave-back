import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { EditTotalCostDto } from '../total-cost.validation';
import mongoose, { Model, Types } from 'mongoose';
import { IUser } from 'src/modules/users/user/users.interface';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from 'src/modules/users/user/users.model';
import { House } from 'src/modules/house/house.model';
import { ItemCost } from 'src/modules/item-cost/item-cost.model';
import { HouseCost } from 'src/modules/house-cost/house-cost.model';
import { TotalCost } from '../total-cost.model';
import { IItemCost } from 'src/modules/item-cost/item-cost.interface';
import { COLLECTIONS, REFERENCE } from 'src/common/config/consts';

@Injectable()
export class TotalCostService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(ItemCost.name) private readonly itemCostModel: Model<ItemCost>,
        @InjectModel(TotalCost.name) private readonly totalCostModel: Model<TotalCost>,
        @InjectModel(HouseCost.name) private readonly houseCostModel: Model<HouseCost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    // edit house cost
    async editTotalCost(totalCostId: string, updateDto: EditTotalCostDto, user: IUser) {

        const session = await this.connection.startSession();
        session.startTransaction();

        try {

            // Validate all users involved (current + sharedBy in update)
            const [validateUsers] = await this.houseModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(user.house),
                        members: {
                            $all: [
                                new Types.ObjectId(user._id),
                                ...updateDto.sharedBy.map(id => new Types.ObjectId(id))
                            ]
                        }
                    }
                }
            ]);
            if (!validateUsers) throw new Error("Invalid request");

            // Load the existing TotalCost document
            const [totalCost] = await this.totalCostModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(totalCostId),
                        house: new Types.ObjectId(user.house),
                        items: {
                            $elemMatch: {
                                sharedBy: new Types.ObjectId(user._id)
                            }
                        }
                    }
                },
            ])
            
            if (!totalCost) throw new NotFoundException(`Invalid request`);

            if (totalCost.categorized === false) {
                updateDto = await this.changeQuantity(updateDto);
            }

            // Extract shared user info
            const currentUsers = totalCost.items.map(entry => ({
                itemId: entry.itemId.toString(),
                sharedBy: entry.sharedBy.toString(),
            }));
            const updatedUsers = updateDto.sharedBy.map(id => id.toString());

            // Determine which users were removed and which were added
            // Removed users
            const removedUsers = currentUsers.filter(u => !updatedUsers.includes(u.sharedBy));
            const removedSet = new Set(
                removedUsers.map(u => `${u.itemId}_${u.sharedBy}`)
            );

            // Added users
            const existingSharedBy = currentUsers.map(u => u.sharedBy);
            const addedUsers = updatedUsers.filter(u => !existingSharedBy.includes(u));

            // Calculate the distribution of cents
            const totalPriceCents = Math.round(updateDto.price * updateDto.quantity * 100);
            const basePerPerson = Math.floor(totalPriceCents / updateDto.sharedBy.length);
            const remainder = totalPriceCents % updateDto.sharedBy.length;

            const centsDistributionMap = {};

            let extraCount = 0;
            for (const userId of updateDto.sharedBy) {
                let userCents = basePerPerson;
                if (extraCount < remainder) {
                    userCents += 1;
                    extraCount++;
                }
                centsDistributionMap[userId] = userCents;
            }

            const itemCostDocs: IItemCost[] = [];
            const newItemsToPush = [];

            console.log('currentUsers:', currentUsers);
            console.log('existingSharedBy:', existingSharedBy);
            console.log('Removed Users:', removedUsers);
            console.log('Added Users:', addedUsers);


            // Handle removed users
            // We are deleting itemCosts and pulling from totalCost.item using bulk operations
            // Note that we are not updating totalcopst.price, quantity, or totalCost here
            // We will handle that later
            if (removedUsers.length > 0) {

                const deleteOps = removedUsers.map(user => ({
                    deleteOne: {
                        filter: {
                            _id: new Types.ObjectId(user.itemId),
                            user: new Types.ObjectId(user.sharedBy),
                        }
                    }
                }));

                await this.itemCostModel.bulkWrite(deleteOps, { session });

                const pulls = removedUsers.map(user => ({
                    itemId: new Types.ObjectId(user.itemId),
                    sharedBy: new Types.ObjectId(user.sharedBy),
                }));

                await this.totalCostModel.updateOne(
                    { _id: new Types.ObjectId(totalCostId) },
                    {
                        $pull: {
                            items: { $or: pulls },
                        },
                        $set: { updatedAt: new Date() }
                    },
                    { session }
                );
            }

            // Handle added users
            // We are creating new itemCosts and pushing to totalCost.item using bulk operations
            // Note that we are not updating totalcopst.price, quantity, or totalCost here
            // We will handle that later
            if (addedUsers.length > 0) {

                for (const userId of addedUsers) {
                    const newItemId = new Types.ObjectId();

                    // Get cents from map
                    const userCents = centsDistributionMap[userId];
                    const userTotalPrice = userCents / 100;
                    const userPrice = parseFloat((userTotalPrice / updateDto.quantity).toFixed(2));

                    itemCostDocs.push({
                        _id: newItemId,
                        name: updateDto.name,
                        price: userPrice,
                        quantity: updateDto.quantity,
                        totalPrice: userTotalPrice,
                        paidBy: new Types.ObjectId(totalCost.paidBy),
                        user: new Types.ObjectId(userId),
                        house: new Types.ObjectId(user.house),
                        singleCost: null,
                        totalCost: new Types.ObjectId(totalCostId),
                        houseCost: totalCost.houseCost,
                    });

                    newItemsToPush.push({
                        itemId: newItemId,
                        sharedBy: new Types.ObjectId(userId),
                    });
                }

                // Insert new itemCosts
                await this.itemCostModel.insertMany(itemCostDocs, { session });

                // Push new items to totalCost.item
                await this.totalCostModel.updateOne(
                    { _id: new Types.ObjectId(totalCostId) },
                    {
                        $push: {
                            items: { $each: newItemsToPush },
                        },
                        $set: { updatedAt: new Date() }
                    },
                    { session }
                );
            }

            // If only price/quantity changed (no added/removed users), reset itemCosts
            // We will update the itemCosts with the new price and quantity using bulk operations
            // Only update itemCosts
            // Note that we are not updating totalcopst.price, quantity, or totalCost here
            // We will handle that later
            const bulkOps = [];
            for (const item of totalCost.items) {
                const itemIdStr = item.itemId.toString();
                const sharedByStr = item.sharedBy.toString();
                const key = `${itemIdStr}_${sharedByStr}`;

                // ⛔ Skip if in removed set
                if (removedSet.has(key)) {
                    continue;
                }

                // Get cents from map
                const userCents = centsDistributionMap[sharedByStr];
                const userTotalPrice = userCents / 100;
                const userPrice = parseFloat((userTotalPrice / updateDto.quantity).toFixed(2));

                console.log(`Updating: ${sharedByStr}`, userTotalPrice, userPrice);

                bulkOps.push({
                    updateOne: {
                        filter: {
                            _id: new Types.ObjectId(item.itemId),
                            user: new Types.ObjectId(sharedByStr),
                        },
                        update: {
                            $set: {
                                name: updateDto.name,
                                price: userPrice,
                                quantity: updateDto.quantity,
                                totalPrice: userTotalPrice,
                                updatedAt: new Date()
                            }
                        }
                    }
                });
            }

            // Execute bulk update for ItemCost
            await this.itemCostModel.bulkWrite(bulkOps, { session });

            // Update TotalCost document
            await this.totalCostModel.updateOne(
                { _id: new Types.ObjectId(totalCostId) },
                {
                    $set: {
                        name: updateDto.name,
                        price: updateDto.price,
                        quantity: updateDto.quantity,
                        totalPrice: parseFloat((updateDto.price * updateDto.quantity).toFixed(2)),
                        updatedAt: new Date()
                    }
                },
                { session }
            );

            // Commit transaction
            await session.commitTransaction();

        }
        catch (err) {
            await session.abortTransaction();
            throw new BadRequestException(err.message);
        }
        finally {
            session.endSession();
        }
    }

    // Delete total cost
    async deleteTotalCost(totalCostId: string, user: IUser) {

        const session = await this.connection.startSession();
        try {
            session.startTransaction();

            const [res] = await this.totalCostModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(totalCostId),
                        house: new Types.ObjectId(user.house),
                        items: {
                            $elemMatch: {
                                sharedBy: new Types.ObjectId(user._id)
                            }
                        }
                    }
                },
                // lookup house cost
                {
                    $lookup: {
                        from: COLLECTIONS.houseCosts,
                        localField: REFERENCE.houseCost,
                        foreignField: '_id',
                        as: 'houseCost'
                    }
                },
                {
                    $unwind: {
                        path: '$houseCost',
                        preserveNullAndEmptyArrays: true
                    }
                },
                {
                    $project: {
                        _id: 1,
                        houseCostId: '$houseCost._id',
                        houseCostTotalCostsLength: { $size: '$houseCost.totalCosts' },
                    }
                }
            ]);
            if (!res) {
                throw new NotFoundException(`Invalid request`);
            }

            // delete total cost
            await this.totalCostModel.deleteOne({ _id: new Types.ObjectId(totalCostId) }).session(session);

            // delete all item costs associated with this total cost
            await this.itemCostModel.deleteMany({ totalCost: new Types.ObjectId(totalCostId) }).session(session);

            // if res.houseCostTotalCostsLength is 1, delete the house cost
            if (res.houseCostTotalCostsLength === 1) {
                await this.houseCostModel.deleteOne({ _id: res.houseCostId }).session(session);
            }
            else {
                // else, pull the total cost from house cost
                await this.houseCostModel.updateOne(
                    { _id: res.houseCostId },
                    {
                        $pull: {
                            totalCosts: new Types.ObjectId(totalCostId),
                        },
                        $set: { updatedAt: new Date() }
                    },
                    { session }
                );
            }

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

    // change quantity of item in single cost if categorized is false
    changeQuantity(body: EditTotalCostDto): Promise<EditTotalCostDto> {
        return Promise.resolve({
            ...body,
            name: "Uncategorized Item",
            quantity: 1
        });
    }
}
