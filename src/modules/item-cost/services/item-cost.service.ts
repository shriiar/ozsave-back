import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { SingleCost } from 'src/modules/single-cost/single-cost.model';
import { User } from 'src/modules/users/user/users.model';
import { ItemCost } from '../item-cost.model';
import mongoose, { Model, Types } from 'mongoose';
import { EditSingleCostItemDto } from '../item-cost.validation';
import { IUser } from 'src/modules/users/user/users.interface';
import { CommonService } from 'src/common/services/common.service';
import { IItemCost } from '../item-cost.interface';
import { COLLECTIONS, REFERENCE } from 'src/common/config/consts';

@Injectable()
export class ItemCostService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(SingleCost.name) private readonly singleCostModel: Model<SingleCost>,
        @InjectModel(ItemCost.name) private readonly itemCostModel: Model<ItemCost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly commonService: CommonService,
    ) { }

    async getSingleCostItems(costId: string, user: IUser) {
        const res = await this.itemCostModel.aggregate<IItemCost>([
            {
                $match: {
                    singleCost: new mongoose.Types.ObjectId(costId),
                    user: new Types.ObjectId(user._id),
                    house: new mongoose.Types.ObjectId(user.house),
                }
            }
        ])
        
        return res;
    }


    async editSingleCostItem(itemId: string, body: EditSingleCostItemDto, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {

            // start transaction
            session.startTransaction();

            const [res] = await this.itemCostModel.aggregate([
                {
                    $match: {
                        _id: new mongoose.Types.ObjectId(itemId),
                        user: user.role === 'user' ? new Types.ObjectId(user._id) : { $exists: true },
                        house: new mongoose.Types.ObjectId(user.house),
                    }
                },
                // lookup to get the single cost details
                {
                    $lookup: {
                        from: COLLECTIONS.singleCosts,
                        localField: REFERENCE.singleCost,
                        foreignField: '_id',
                        as: 'singleCost'
                    }
                },
                {
                    $unwind: {
                        path: '$singleCost',
                        preserveNullAndEmptyArrays: true
                    }
                }
            ]);
            if (!res) throw new Error("Invalid request");

            // We cannot change quantity if the single cost is not categorized, we can only update the price
            if (res?.singleCost?.categorized === false && body?.quantity) {
                delete body.quantity;
            }

            // We can not update the name as well if categrized is false
            if (res?.singleCost?.categorized === false && body?.name) {
                delete body.name;
            }

            const updateDto: any = this.commonService.buildUpdateFields<EditSingleCostItemDto>(body, res);
            if (!updateDto) throw new Error("No fields to update");

            // if updataeDto has price then we calculate the total price
            if (updateDto.price !== undefined || updateDto.quantity !== undefined) {
                const price = updateDto.price !== undefined ? updateDto.price : res.price;
                const quantity = updateDto.quantity !== undefined ? updateDto.quantity : res.quantity;
                updateDto.totalPrice = price * quantity;
            }

            // Update the item cost
            await this.itemCostModel.updateOne(
                {
                    _id: new mongoose.Types.ObjectId(itemId),
                },
                {
                    $set: {
                        ...updateDto,
                        updatedAt: new Date(),
                    }
                },
                { session }
            );

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();
        }
        catch (error) {
            await session.abortTransaction();
            throw error;
        }
    }

    async deleteSingleCostItem(itemId: string, costId: string, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            const [res] = await this.itemCostModel.aggregate([
                {
                    $match: {
                        _id: new mongoose.Types.ObjectId(itemId),
                        user: user.role === 'user' ? new Types.ObjectId(user._id) : { $exists: true },
                        singleCost: new mongoose.Types.ObjectId(costId),
                        house: new mongoose.Types.ObjectId(user.house),
                    }
                },
                // lookup to get the single cost details
                {
                    $lookup: {
                        from: COLLECTIONS.singleCosts,
                        localField: REFERENCE.singleCost,
                        foreignField: '_id',
                        as: 'singleCost'
                    }
                },
                {
                    $unwind: {
                        path: '$singleCost',
                        preserveNullAndEmptyArrays: true
                    }
                },
                {
                    $project: {
                        _id: 1,
                        // get single cost items length 
                        itemsLength: { $size: '$singleCost.items' }
                    }
                }
            ]);
            if (!res) throw new Error("Invalid request");

            // Delete the item cost
            await this.itemCostModel.deleteOne(
                { _id: new mongoose.Types.ObjectId(itemId) },
                { session }
            );

            if (res.itemsLength === 1) {
                // if items length is 1 then we need to delete the whole single cost
                await this.singleCostModel.deleteOne({
                    _id: new Types.ObjectId(costId),
                    house: new Types.ObjectId(user.house)
                }, { session });
            }
            else {
                // pull the item from the single cost
                await this.singleCostModel.updateOne(
                    { _id: new mongoose.Types.ObjectId(costId) },
                    {
                        $pull: { items: new mongoose.Types.ObjectId(itemId) },
                        $set: { updatedAt: new Date() }
                    },
                    { session }
                );
            }

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();
        }
        catch (error) {
            await session.abortTransaction();
            throw error;
        }
    }
}
