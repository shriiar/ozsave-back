import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { CommonService } from 'src/common/services/common.service';
import { House } from 'src/modules/house/house.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { User } from 'src/modules/users/user/users.model';
import { AddCostDto } from '../cost.validation';
import { ICost } from '../cost.interface';
import { Cost } from '../cost.model';

@Injectable()
export class CostService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        // private readonly commonService: CommonService,
    ) { }

    async addCost(body: AddCostDto, user: IUser) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            // loop through each cost item
            for (const cost of body.costs) {

                const [res] = await this.houseModel.aggregate([
                    {
                        $match: {
                            _id: new Types.ObjectId(user.house),
                            members: {
                                $all: [
                                    new Types.ObjectId(user._id),
                                    new Types.ObjectId(cost.paidBy),
                                    ...cost.sharedBy.map(id => new Types.ObjectId(id))
                                ]
                            }
                        }
                    }
                ]);
                if (!res) throw new Error("Invalid request");

                // create cost item
                const newCost = new this.costModel({
                    _id: new Types.ObjectId(),
                    name: cost.name,
                    date: cost.date || new Date(),
                    paidBy: new Types.ObjectId(cost.paidBy),
                    addedBy: new Types.ObjectId(user._id),
                    updatedBy: new Types.ObjectId(user._id),
                    sharedBy: cost.sharedBy.map(id => new Types.ObjectId(id)),
                    price: Math.round(cost.price * 100) / 100,
                    house: new Types.ObjectId(user.house),
                    files: cost.files || [],
                    notes: cost.notes || null,
                });
                await newCost.save({ session });
            }

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();
        }
        catch (error) {
            // Abort the transaction in case of an error
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    }

    // get unique user ids
    getUniqueUserIds = (...costGroups: ICost[][]): string[] => {
        const uniqueUserIds = new Set<string>();

        costGroups.flat().forEach(cost => {
            cost.sharedBy.forEach(userId => uniqueUserIds.add(userId.toString()));
        });

        return Array.from(uniqueUserIds);
    };

}
