import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { CommonService } from 'src/common/services/common.service';
import { AnalyticsService } from 'src/modules/analytics/services/analytics.service';
import { House } from 'src/modules/house/house.model';
import { AddIncomeDto, EditIncomeDto } from '../income.validation';
import { IUser } from 'src/modules/users/user/users.interface';
import { Income } from '../income.model';
import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { toCents } from 'src/utils';

@Injectable()
export class IncomeService {

    constructor(
        @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        // private readonly balanceService: BalanceService,
        private readonly analyticsService: AnalyticsService,
        private readonly commonService: CommonService,
    ) { }

    async getIncomes(page: number, limit: number, filter: any, user: IUser) {
        page = page || 1;
        limit = limit || 10;
        const skip = (page - 1) * limit;

        let { name, source, from, to, sortBy, sortOrder } = filter;

        // Parse dates in user timezone (same as costs)
        if (from) from = moment.tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE).startOf('day').toDate();
        if (to) to = moment.tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE).endOf('day').toDate();

        const today = moment.tz(DEFAULT_TIMEZONE);
        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        if (from) searchCond.push({ date: { $gte: from } });
        if (to) searchCond.push({ date: { $lte: to } });

        if (source) searchCond.push({ source });

        if (name) {
            searchCond.push({
                name: { $regex: String(name).trim(), $options: 'i' },
            });
        }

        // IMPORTANT: income belongs to current user
        searchCond.push({ addedBy: new Types.ObjectId(user._id) });

        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
                house: new Types.ObjectId(user.house),
            },
        };

        const [res] = await this.incomeModel.aggregate([
            matchStage,

            // expose dollars like costs
            {
                $project: {
                    _id: 1,
                    name: 1,
                    date: 1,
                    status: 1,
                    source: 1,
                    amountCents: 1,
                    amount: { $round: [{ $divide: ['$amountCents', 100] }, 2] },
                },
            },

            {
                $facet: {
                    data: [
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                    ],
                    total: [{ $count: 'total' }],
                    amounts: [
                        // if you want totals for the *returned page* like costs do:
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                        {
                            $group: {
                                _id: null,
                                totalAmountCents: { $sum: { $ifNull: ['$amountCents', 0] } },
                            },
                        },
                        {
                            $project: {
                                _id: 0,
                                totalAmount: { $round: [{ $divide: ['$totalAmountCents', 100] }, 2] },
                            },
                        },
                    ],
                },
            },

            {
                $project: {
                    data: 1,
                    total: { $arrayElemAt: ['$total.total', 0] },
                    amounts: { $arrayElemAt: ['$amounts', 0] },
                },
            },
        ]);

        return res;
    }

    async getIncomeById(id: string, user: IUser) {
        if (!Types.ObjectId.isValid(id)) {
            throw new BadRequestException('Invalid income id');
        }

        const income = await this.incomeModel.aggregate([
            {
                $match: {
                    _id: new Types.ObjectId(id),
                    house: new Types.ObjectId(user.house),
                    addedBy: new Types.ObjectId(user._id),
                },
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    date: 1,
                    status: 1,
                    source: 1,
                    notes: 1,
                    amountCents: 1,
                    amount: {
                        $round: [{ $divide: ['$amountCents', 100] }, 2],
                    },
                    createdAt: 1,
                    updatedAt: 1,
                },
            },
        ]);

        if (!income.length) {
            throw new NotFoundException('Income not found');
        }

        return income[0];
    }

    async addIncome(body: AddIncomeDto, user: IUser) {
        if (!user.house) {
            throw new BadRequestException('User has no house');
        }

        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            // cents calc (same style as costs)
            const raw = Number(body.amount);
            if (!Number.isFinite(raw)) {
                throw new BadRequestException('Amount must be a valid number');
            }
            const amountCents = Math.round(Number(raw.toFixed(2)) * 100);

            const income = new this.incomeModel({
                name: body.name,
                amountCents,
                date: body.date ? new Date(body.date) : new Date(),
                source: body.source ?? 'manual',
                status: body.status ?? 'confirmed',
                tags: body.tags ?? [],
                files: [],
                notes: body.notes ?? null,

                addedBy: new Types.ObjectId(user._id),
                updatedBy: new Types.ObjectId(user._id),
                house: new Types.ObjectId(user.house),
            });

            await income.save({ session });

            // analytics: income bucket
            await this.analyticsService.onIncomeAdd(
                {
                    house: income.house,
                    userId: income.addedBy,      // "receivedBy" is always current user
                    amountCents: income.amountCents,
                    date: income.date,
                },
                session,
            );

            await session.commitTransaction();
            return income;
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }

    async editIncome(incomeId: string, body: EditIncomeDto, user: IUser) {
        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            const income = await this.incomeModel.findOne({
                _id: new Types.ObjectId(incomeId),
                house: new Types.ObjectId(user.house),
                addedBy: new Types.ObjectId(user._id), // HARD RULE: can only edit own income
            }).session(session);

            if (!income) throw new BadRequestException('Invalid request');

            // snapshot BEFORE changes for analytics
            const oldSnap = {
                house: new Types.ObjectId(income.house as any),
                userId: new Types.ObjectId(income.addedBy as any),
                amountCents: income.amountCents,
                date: income.date,
            };

            const updateDto: any = this.commonService.buildUpdateFields<EditIncomeDto>(
                body,
                income as any,
            );
            if (!updateDto) throw new BadRequestException('No fields to update');

            // never allow these from client
            delete updateDto.addedBy;
            delete updateDto.house;

            if (updateDto.amount != null) {
                updateDto.amountCents = toCents(updateDto.amount);
                delete updateDto.amount;
            }

            Object.assign(income, updateDto, {
                updatedBy: new Types.ObjectId(user._id),
                updatedAt: new Date(),
            });

            await income.save({ session });

            // snapshot AFTER changes
            const newSnap = {
                house: new Types.ObjectId(income.house as any),
                userId: new Types.ObjectId(income.addedBy as any),
                amountCents: income.amountCents,
                date: income.date,
            };

            // analytics: let service decide if anything actually changed
            await this.analyticsService.onIncomeEdit(
                {
                    house: income.house,
                    old: oldSnap,
                    next: newSnap,
                },
                session,
            );

            await session.commitTransaction();
            return income;
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }


    async deleteIncome(incomeId: string, user: IUser) {
        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            const income = await this.incomeModel.findOne({
                _id: new Types.ObjectId(incomeId),
                house: new Types.ObjectId(user.house),
                addedBy: new Types.ObjectId(user._id), // only owner can delete
            }).session(session);

            if (!income) {
                throw new BadRequestException('Invalid request');
            }

            // snapshot BEFORE delete for analytics
            const snap = {
                house: new Types.ObjectId(income.house as any),
                userId: new Types.ObjectId(income.addedBy as any),
                amountCents: income.amountCents,
                date: income.date,
            };

            // actually delete the income
            await income.deleteOne({ session });

            // analytics: reverse this income
            await this.analyticsService.onIncomeDelete(
                {
                    house: snap.house,
                    userId: snap.userId,
                    amountCents: snap.amountCents,
                    date: snap.date,
                },
                session,
            );

            await session.commitTransaction();

            // you can return whatever shape you prefer
            return { deleted: true, id: incomeId };
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }
}
