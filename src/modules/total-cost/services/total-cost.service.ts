import { Injectable } from '@nestjs/common';
import { EditTotalCostDto } from '../total-cost.validation';
import mongoose, { Model, Types } from 'mongoose';
import { IUser } from 'src/modules/users/user/users.interface';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from 'src/modules/users/user/users.model';
import { House } from 'src/modules/house/house.model';
import { ItemCost } from 'src/modules/item-cost/item-cost.model';
import { HouseCost } from 'src/modules/house-cost/house-cost.model';
import { TotalCost } from '../total-cost.model';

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
    async editTotalCost(body: EditTotalCostDto, costId: string | Types.ObjectId, user: IUser) {
        console.log(body, costId, user);

        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            const [res] = await this.houseModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(user.house),
                        members: {
                            $all: [
                                new Types.ObjectId(user._id),
                                ...body.sharedBy.map(id => new Types.ObjectId(id))
                            ]
                        }
                    }
                },
                
            ]);

            console.log(res);
            if (!res) throw new Error("Invalid request");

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
}
