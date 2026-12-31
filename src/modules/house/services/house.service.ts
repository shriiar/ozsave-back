import { BadRequestException, Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { IHouse } from '../house.interface';
import { IUser } from 'src/modules/users/user/users.interface';
import { AddHouseDto } from '../house.validation';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import { User } from 'src/modules/users/user/users.model';
import mongoose, { Model } from 'mongoose';
import { House } from '../house.model';
import { HouseJoinService } from './house-join.service';
import { inTransaction } from 'src/common/utils/transaction';
import { backfillExitLocks } from './house-exit.helper';
import { rebuildRealPairs } from 'src/modules/balance/services/balance-rebuild';


@Injectable()
export class HouseService implements OnModuleInit {
    private readonly logger = new Logger(HouseService.name);

    constructor(
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly joinService: HouseJoinService,
    ) { }

    // Once: lock costs and payments in older houses whose people have since left (see backfillExitLocks)
    async onModuleInit() {
        try {
            const done = await backfillExitLocks(this.connection);
            if (done) this.logger.log(`Locked ${done.costs} costs and ${done.payments} payments from people who left`);
        } catch (e: any) {
            this.logger.error(`exit-lock backfill failed: ${e?.message ?? e}`);
        }
        // Once, after that: "who owes whom" as real pairs (see rebuildRealPairs)
        try {
            const pairs = await rebuildRealPairs(this.connection);
            if (pairs) this.logger.log(`Real pairs: ${JSON.stringify(pairs)}`);
        } catch (e: any) {
            this.logger.error(`real-pairs rebuild failed: ${e?.message ?? e}`);
        }
    }

    // add house
    async addHouse(body: AddHouseDto, user: IUser) {
        // check if user is already in a house
        if (user?.house) {
            throw new BadRequestException("User already in a house");
        }
        const me = new mongoose.Types.ObjectId(String(user._id));
        const name = String(body.name ?? '').trim();
        if (name.length < 3) throw new BadRequestException("The house name needs at least 3 letters");

        // One transaction, run again if it clashes. Being out of a house is checked inside it: if a house
        // accepts their join request at this same moment, only one of the two happens.
        await inTransaction(this.connection, async (session) => {
            const free = await this.userModel
                .findOne({ _id: me, $or: [{ house: null }, { house: { $exists: false } }] })
                .session(session);
            if (!free) throw new BadRequestException("User already in a house");

            const newHouse = new this.houseModel({ name, admin: me, members: [me] });
            const savedHouse = await newHouse.save({ session });
            await this.joinService.setNewCode(savedHouse._id, session);
            await this.joinService.clearRequestOf(user._id, session);

            // once house is created, the user becomes admin for the house;
            // remove all house invitations as the user is now in a house
            const set = await this.userModel.updateOne(
                { _id: me, $or: [{ house: null }, { house: { $exists: false } }] },
                { $set: { house: savedHouse._id, houseInvitations: [], role: 'admin' } },
                { session },
            );
            if (!set.matchedCount) throw new BadRequestException("User already in a house");
        });
    }
}
