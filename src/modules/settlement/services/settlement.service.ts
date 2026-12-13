import { NotificationService } from 'src/modules/notification/services/notification.service';
import { formerMembers, joinNames } from 'src/modules/house/services/house-exit.helper';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { CommonService } from 'src/common/services/common.service';
import { BalanceService } from 'src/modules/balance/services/balance.service';
import { House } from 'src/modules/house/house.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { AddSettlementDto, EditSettlementDto } from '../settlement.validation';
import { toCents } from 'src/utils';
import { Settlement } from '../settlement.model';
import { Balance } from 'src/modules/balance/balance.model';

@Injectable()
export class SettlementService {

    constructor(
        @InjectModel(Settlement.name) private readonly settlementModel: Model<Settlement>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly balanceService: BalanceService,
        private readonly commonService: CommonService,
        private readonly notify: NotificationService,
    ) { }

    async addSettlement(body: AddSettlementDto, user: IUser) {
        const session = await this.connection.startSession();
        try {
            session.startTransaction();

            const fromUser = new Types.ObjectId(user._id);
            const toUser = new Types.ObjectId(body.payTo);

            if (fromUser.equals(toUser)) throw new Error("Invalid request");

            // Validate membership (same style as cost)
            const [res] = await this.houseModel
                .aggregate([
                    {
                        $match: {
                            _id: new Types.ObjectId(user.house),
                            members: {
                                $all: [
                                    fromUser,
                                    toUser,
                                ],
                            },
                        },
                    },
                ])
                .session(session);
            if (!res) throw new Error("That person isn't in the house any more. Refresh and try again.");

            const amountCents = toCents(body.amount);
            if (amountCents <= 0) throw new Error("Invalid request");

            // get the balance doc from balance collection 
            const existingBalance = await this.balanceModel.findOne({
                house: new Types.ObjectId(user.house),
                from: fromUser,
                to: toUser,
            }).session(session);
            if (!existingBalance) {
                throw new Error("No existing balance to settle");
            }

            if (existingBalance && existingBalance.amountCents < amountCents) {
                throw new Error("Settlement amount exceeds existing balance");
            }

            const doc = new this.settlementModel({
                _id: new Types.ObjectId(),
                house: new Types.ObjectId(user.house),
                fromUser,
                toUser,
                amountCents,
                date: new Date(),
                note: body.notes ?? null,

                addedBy: new Types.ObjectId(user._id),
                updatedBy: new Types.ObjectId(user._id),
            });
            await doc.save({ session });

            // balances
            await this.balanceService.applyForAdd(
                {
                    house: doc.house,
                    paidBy: doc.fromUser,
                    sharedBy: [doc.toUser] as any,
                    amountCents: amountCents,
                },
                session
            );

            await this.balanceService.compactHouseBalances(user.house, session);

            await session.commitTransaction();
            this.notify.settlementAdded(user, doc.toUser as any, Number(doc.amountCents));
            return doc;
        } catch (e) {
            await session.abortTransaction();
            throw e;
        } finally {
            session.endSession();
        }
    }

    async editSettlement(settlementId: string, body: EditSettlementDto, user: IUser) {

        const session = await this.connection.startSession();
        try {

            session.startTransaction();

            const settlement = await this.settlementModel.findOne({
                _id: new Types.ObjectId(settlementId),
                house: new Types.ObjectId(user.house),
            }).session(session);
            if (!settlement) throw new Error("Invalid request");

            if (!new Types.ObjectId(settlement.fromUser as any).equals(new Types.ObjectId(user._id))) {
                throw new Error("Invalid request");
            }

            // a payment with someone who left can't change: it would reopen a balance nobody can settle
            {
                const houseDoc = await this.houseModel.findById(user.house).select({ members: 1 }).session(session).lean();
                const gone = await formerMembers(this.connection, (houseDoc?.members ?? []) as Types.ObjectId[], [settlement.fromUser as any, settlement.toUser as any], session);
                if (gone.length) throw new Error(`${joinNames(gone)} ${gone.length === 1 ? 'has' : 'have'} left the house, so this payment can't be changed any more.`);
            }

            // How much this payment is allowed to settle. The stored balance (from -> to) already has
            // this payment's current amount subtracted from it, so the ceiling is that balance plus
            // what this payment covers today — i.e. the debt as it stood before this payment.
            // Without this, editing a payment could claim to settle far more than is actually owed.
            const oldAmountCents = Number(settlement.amountCents ?? 0);
            const currentBalance = await this.balanceModel.findOne({
                house: new Types.ObjectId(user.house),
                from: new Types.ObjectId(settlement.fromUser as any),
                to: new Types.ObjectId(settlement.toUser as any),
            }).session(session);
            const availableCents = Number(currentBalance?.amountCents ?? 0) + oldAmountCents;

            const oldSnap = {
                house: new Types.ObjectId(settlement.house as any),
                paidBy: new Types.ObjectId(settlement.fromUser as any),
                sharedBy: [settlement.toUser as any],
                amountCents: Number(settlement.amountCents ?? 0),
            };

            const updateDto: any = this.commonService.buildUpdateFields<EditSettlementDto>(
                body,
                settlement as any,
            );
            if (!updateDto) throw new Error("No fields to update");

            if (updateDto.payTo) delete updateDto.payTo;

            if (updateDto.amount != null) {
                const cents = toCents(updateDto.amount);
                if (cents <= 0) throw new Error("Invalid request");
                if (cents > availableCents) throw new Error("Settlement amount exceeds what's still owed");
                updateDto.amountCents = cents;
                delete updateDto.amount;
            }

            if (updateDto.notes !== undefined) {
                updateDto.notes = updateDto.notes?.trim?.() ?? updateDto.notes;
                if (updateDto.notes === "") updateDto.notes = null;
            }

            Object.assign(settlement, updateDto, {
                updatedBy: new Types.ObjectId(user._id),
                updatedAt: new Date(),
            });

            // return

            await settlement.save({ session });

            const newSnap = {
                house: new Types.ObjectId(settlement.house as any),
                paidBy: new Types.ObjectId(settlement.fromUser as any),
                sharedBy: [settlement.toUser as any],
                amountCents: Number(settlement.amountCents ?? 0),
            };

            // balances: reverse old effect, apply new effect
            await this.balanceService.applyForEdit(oldSnap, newSnap, session);
            await this.balanceService.compactHouseBalances(user.house, session);

            await session.commitTransaction();
            this.notify.settlementEdited(user, settlement.toUser as any, oldAmountCents, Number(settlement.amountCents));
            return settlement;
        } catch (e) {
            await session.abortTransaction();
            throw e;
        } finally {
            session.endSession();
        }
    }

    async deleteSettlement(settlementId: string, user: IUser) {

        const session = await this.connection.startSession();
        try {

            session.startTransaction();

            // get the doc first so we can reverse its effect
            const existing = await this.settlementModel.findOne({
                _id: new Types.ObjectId(settlementId),
                house: new Types.ObjectId(user.house),
            }).session(session);
            if (!existing) throw new Error('Invalid request');

            // a payment with someone who left can't change: it would reopen a balance nobody can settle
            {
                const houseDoc = await this.houseModel.findById(user.house).select({ members: 1 }).session(session).lean();
                const gone = await formerMembers(this.connection, (houseDoc?.members ?? []) as Types.ObjectId[], [existing.fromUser as any, existing.toUser as any], session);
                if (gone.length) throw new Error(`${joinNames(gone)} ${gone.length === 1 ? 'has' : 'have'} left the house, so this payment can't be deleted any more.`);
            }

            const deleted = await this.settlementModel.findOneAndDelete({ _id: existing._id }).session(session);
            if (!deleted) throw new Error('Invalid request');

            await this.balanceService.applyForRemove(
                {
                    house: deleted.house,
                    paidBy: deleted.fromUser,
                    sharedBy: [deleted.toUser] as any,
                    amountCents: deleted.amountCents,
                },
                session
            );

            // compact after delete
            await this.balanceService.compactHouseBalances(user.house, session);

            await session.commitTransaction();
            const other = String(deleted.fromUser) === String(user._id) ? deleted.toUser : deleted.fromUser;
            this.notify.settlementDeleted(user, other as any, Number(deleted.amountCents));
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }
}
