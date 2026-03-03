import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import * as moment from 'moment-timezone';
import mongoose, { Model, Types } from 'mongoose';
import { CommonService } from 'src/common/services/common.service';
import { House } from 'src/modules/house/house.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { AddCostDto, EditCostDto } from '../cost.validation';
import { ICost } from '../cost.interface';
import { Cost } from '../cost.model';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { BalanceService } from 'src/modules/balance/services/balance.service';
import { AnalyticsService } from 'src/modules/analytics/services/analytics.service';
import { UserCostAnalyticsService } from 'src/modules/user-analytics/services/user-cost-analytics.service';

// convert dollars to cents
const toCents = (n: number) => Math.round(Number(n.toFixed(2)) * 100);

@Injectable()
export class CostService {

    constructor(
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly balanceService: BalanceService,
        private readonly userCostAnalyticsService: UserCostAnalyticsService,
        private readonly commonService: CommonService,
    ) { }

    async getCosts(page: number, limit: number, filter: any, user: IUser) {

        page = page || 1;
        limit = limit || 10;
        const skip = (page - 1) * limit;

        let { paidBy, isOnlyUserCost, from, to, sortBy, sortOrder } = filter;

        // If from and to are provided, parse them; otherwise default to today
        if (from) from = moment.tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE).startOf('day').toDate();
        if (to) to = moment.tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE).endOf('day').toDate();

        const today = moment.tz(DEFAULT_TIMEZONE);

        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        // Always restrict to THIS user's relevant costs
        searchCond.push({
            $or: [{ paidBy: new Types.ObjectId(user._id) }, { sharedBy: new Types.ObjectId(user._id) }],
        });

        if (from) {
            searchCond.push({ date: { $gte: from } });
        }
        if (to) {
            searchCond.push({ date: { $lte: to } });
        }
        if (paidBy) {
            searchCond.push({ paidBy: new Types.ObjectId(paidBy) });
        }
        if (isOnlyUserCost) {
            searchCond.push({ paidBy: new Types.ObjectId(user._id) });
        }

        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
                house: new Types.ObjectId(user.house),
            }
        };

        const [res] = await this.costModel.aggregate([
            matchStage,
            {
                $addFields: {
                    userShare: {
                        $cond: {
                            if: { $in: [new Types.ObjectId(user._id), "$sharedBy"] },
                            then: {
                                $round: [
                                    { $divide: [{ $divide: ["$amountCents", 100] }, { $size: "$sharedBy" }] },
                                    2
                                ]
                            },
                            else: 0
                        }
                    }
                }
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    date: 1,
                    // expose dollars to UI
                    amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
                    amountCents: 1,
                    userShare: 1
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
                    ],
                    amounts: [
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                        {
                            $group: {
                                _id: null,
                                totalUserShare: { $sum: { $ifNull: ["$userShare", 0] } },
                                totalAmountCents: { $sum: { $ifNull: ["$amountCents", 0] } }
                            }
                        },
                        {
                            $project: {
                                _id: 0,
                                totalUserShare: { $round: ["$totalUserShare", 2] },
                                totalAmount: { $round: [{ $divide: ["$totalAmountCents", 100] }, 2] }
                            }
                        }
                    ]
                }
            },
            {
                $project: {
                    data: 1,
                    total: { $arrayElemAt: ["$total.total", 0] },
                    amounts: { $arrayElemAt: ["$amounts", 0] }
                }
            }
        ]);
        return res;
    }

    async getCostsCursor(
        limit: number,
        filter: any,
        user: IUser,
        cursor?: string
    ) {
        limit = Number(limit) || 10;

        let { paidBy, isOnlyUserCost, from, to, sortOrder = -1 } = filter;
        sortOrder = Number(sortOrder) === 1 ? 1 : -1;

        // Parse date range
        if (from)
            from = moment
                .tz(from, "YYYY-MM-DD", DEFAULT_TIMEZONE)
                .startOf("day")
                .toDate();

        if (to)
            to = moment
                .tz(to, "YYYY-MM-DD", DEFAULT_TIMEZONE)
                .endOf("day")
                .toDate();

        const today = moment.tz(DEFAULT_TIMEZONE);
        if (!from && to) from = today.startOf("day").toDate();
        if (from && !to) to = today.endOf("day").toDate();

        const searchCond: any[] = [];

        // Restrict to user-related costs
        searchCond.push({
            $or: [
                { paidBy: new Types.ObjectId(user._id) },
                { sharedBy: new Types.ObjectId(user._id) },
            ],
        });

        if (from) searchCond.push({ date: { $gte: from } });
        if (to) searchCond.push({ date: { $lte: to } });

        if (paidBy) searchCond.push({ paidBy: new Types.ObjectId(paidBy) });
        if (isOnlyUserCost)
            searchCond.push({ paidBy: new Types.ObjectId(user._id) });

        // 🔥 Composite cursor (date + _id)
        const { lastId, lastDateIso } = this.decodeCursorDateId(cursor);

        if (lastId && lastDateIso) {
            const lastObjId = new Types.ObjectId(lastId);
            const lastDt = new Date(lastDateIso);

            if (Number.isFinite(lastDt.getTime())) {
                searchCond.push(
                    sortOrder === -1
                        ? {
                            $or: [
                                { date: { $lt: lastDt } },
                                { date: lastDt, _id: { $lt: lastObjId } },
                            ],
                        }
                        : {
                            $or: [
                                { date: { $gt: lastDt } },
                                { date: lastDt, _id: { $gt: lastObjId } },
                            ],
                        }
                );
            }
        }

        const data = await this.costModel.aggregate([
            {
                $match: {
                    house: new Types.ObjectId(user.house),
                    ...(searchCond.length ? { $and: searchCond } : {}),
                },
            },
            {
                $addFields: {
                    userShare: {
                        $cond: {
                            if: { $in: [new Types.ObjectId(user._id), "$sharedBy"] },
                            then: {
                                $round: [
                                    {
                                        $divide: [
                                            { $divide: ["$amountCents", 100] },
                                            { $size: "$sharedBy" },
                                        ],
                                    },
                                    2,
                                ],
                            },
                            else: 0,
                        },
                    },
                },
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    date: 1,
                    amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
                    amountCents: 1,
                    userShare: 1,
                },
            },
            { $sort: { date: sortOrder, _id: sortOrder } },
            { $limit: limit + 1 },
        ]);

        const hasMore = data.length > limit;
        const sliced = hasMore ? data.slice(0, limit) : data;
        const lastRow = sliced.length ? sliced[sliced.length - 1] : null;

        return {
            data: sliced,
            nextCursor: lastRow
                ? this.encodeCursorDateId(
                    String(lastRow._id),
                    new Date(lastRow.date)
                )
                : null,
            hasMore,
        };
    }

    async getSingleCost(costId: string, user: IUser) {

        const cost = await this.costModel.findOne({
            _id: new Types.ObjectId(costId),
            house: new Types.ObjectId(user.house)
        })
            .populate('paidBy', 'name email')
            .populate('addedBy', 'name email')
            .populate('updatedBy', 'name email')
            .populate('sharedBy', 'name email');

        if (!cost) throw new Error("Cost not found");

        // user share in dollars to 2dp
        const included = cost.sharedBy.some(u =>
            new Types.ObjectId(u._id).toString() === new Types.ObjectId(user._id).toString()
        );
        const amountDollars = +(cost.amountCents / 100).toFixed(2);
        const userShare = included
            ? +((cost.amountCents / 100) / cost.sharedBy.length).toFixed(2)
            : 0;

        return {
            ...cost.toObject(),
            amount: amountDollars, // expose dollars
            userShare
        };
    }

    async addCost(body: AddCostDto, user: IUser) {
        const session = await this.connection.startSession();
        try {
            session.startTransaction();

            for (const cost of body.costs) {
                const [res] = await this.houseModel.aggregate([
                    {
                        $match: {
                            _id: new Types.ObjectId(user.house),
                            members: {
                                $all: [
                                    new Types.ObjectId(user._id),
                                    new Types.ObjectId(cost.paidBy),
                                    ...cost.sharedBy.map(id => new Types.ObjectId(id)),
                                ],
                            },
                        },
                    },
                ]).session(session);
                if (!res) throw new Error('Invalid request');

                // dollars -> cents
                const amountCents = toCents(cost.amount);

                const newCost = new this.costModel({
                    _id: new Types.ObjectId(),
                    name: cost.name,
                    date: cost.date || new Date(),
                    paidBy: new Types.ObjectId(cost.paidBy),
                    category: cost.category,
                    addedBy: new Types.ObjectId(user._id),
                    updatedBy: new Types.ObjectId(user._id),
                    sharedBy: cost.sharedBy.map(id => new Types.ObjectId(id)),
                    amountCents: amountCents,
                    house: new Types.ObjectId(user.house),
                    files: cost.files || [],
                    notes: cost.notes || null,
                });
                await newCost.save({ session });

                // update pairwise balances with cents
                await this.balanceService.applyForAdd(
                    {
                        house: newCost.house,
                        paidBy: newCost.paidBy,
                        sharedBy: newCost.sharedBy as any,
                        amountCents: amountCents,
                    },
                    session
                );

                // analytics
                await this.userCostAnalyticsService.onCostAdd(
                    {
                        userId: newCost.paidBy,       // analytics tied to payer
                        houseId: newCost.house,
                        amountCents,
                        category: newCost.category,
                        date: newCost.date,
                        // tags: cost.tags ?? [],      // once you add tags to cost
                        // source: cost.source ?? undefined,
                    },
                    session,
                    true, // upsert analytics for new costs
                );
            }

            // optional: compact once per request
            await this.balanceService.compactHouseBalances(user.house, session);

            await session.commitTransaction();
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }

    async editCost(costId: string, body: EditCostDto, user: IUser) {
        const session = await this.connection.startSession();
        try {
            session.startTransaction();

            const cost = await this.costModel.findOne({
                _id: new Types.ObjectId(costId),
                house: new Types.ObjectId(user.house),
            }).session(session);
            if (!cost) throw new Error('Invalid request');

            const targetPaidBy = body.paidBy
                ? new Types.ObjectId(body.paidBy)
                : (cost.paidBy as Types.ObjectId);

            const targetSharedBy: Types.ObjectId[] = body.sharedBy
                ? body.sharedBy.map(id => new Types.ObjectId(id))
                : (cost.sharedBy as Types.ObjectId[]);

            const [res] = await this.houseModel.aggregate([
                {
                    $match: {
                        _id: new Types.ObjectId(user.house),
                        members: {
                            $all: [
                                new Types.ObjectId(user._id),
                                targetPaidBy,
                                ...targetSharedBy,
                            ],
                        },
                    },
                },
            ]).session(session);
            if (!res) throw new Error('Invalid request');

            const oldSnap = {
                house: new Types.ObjectId(cost.house as any),
                paidBy: new Types.ObjectId(cost.paidBy as any),
                sharedBy: (cost.sharedBy as Types.ObjectId[]).map(x => new Types.ObjectId(x)),
                amountCents: cost.amountCents,
                category: cost.category,
                date: cost.date,
            };

            const updateDto: any = this.commonService.buildUpdateFields<EditCostDto>(
                body,
                cost as any,
            );
            if (!updateDto) throw new Error('No fields to update');

            if (updateDto.paidBy) {
                updateDto.paidBy = new Types.ObjectId(updateDto.paidBy);
            }
            if (updateDto.sharedBy) {
                updateDto.sharedBy = updateDto.sharedBy.map(
                    (id: string) => new Types.ObjectId(id),
                );
            }
            if (updateDto.amount != null) {
                updateDto.amountCents = toCents(updateDto.amount);
                delete updateDto.amount;
            }

            Object.assign(cost, updateDto, {
                updatedBy: new Types.ObjectId(user._id),
                updatedAt: new Date(),
            });
            await cost.save({ session });

            const newSnap = {
                house: new Types.ObjectId(cost.house as any),
                paidBy: new Types.ObjectId(cost.paidBy as any),
                sharedBy: (cost.sharedBy as Types.ObjectId[]).map(x => new Types.ObjectId(x)),
                amountCents: cost.amountCents,
                category: cost.category,
                date: cost.date,
            };

            // balances
            await this.balanceService.applyForEdit(oldSnap, newSnap, session);
            await this.balanceService.compactHouseBalances(user.house, session);

            // ---------- USER COST ANALYTICS ----------
            await this.userCostAnalyticsService.onCostEdit(
                {
                    houseId: oldSnap.house,
                    old: {
                        userId: oldSnap.paidBy,
                        amountCents: oldSnap.amountCents,
                        date: oldSnap.date,
                        category: oldSnap.category,
                        tags: [],          // plug cost.tags when you add them
                        source: undefined, // plug category when you add it
                    },
                    next: {
                        userId: newSnap.paidBy,
                        amountCents: newSnap.amountCents,
                        date: newSnap.date,
                        category: newSnap.category,
                        tags: [],
                        source: undefined,
                    },
                },
                session,
                false
            );

            await session.commitTransaction();
            return cost;
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
        }
    }

    async deleteCost(costId: string, user: IUser) {
        const session = await this.connection.startSession();
        try {
            session.startTransaction();

            // get the doc first so we can reverse its effect
            const deleted = await this.costModel.findOneAndDelete({
                _id: new Types.ObjectId(costId),
                house: new Types.ObjectId(user.house),
            }).session(session);
            if (!deleted) throw new Error('Invalid request');

            await this.balanceService.applyForRemove(
                {
                    house: deleted.house,
                    paidBy: deleted.paidBy,
                    sharedBy: deleted.sharedBy as any,
                    amountCents: deleted.amountCents,
                },
                session
            );

            // compact after delete
            await this.balanceService.compactHouseBalances(user.house, session);

            // analytics
            await this.userCostAnalyticsService.onCostDelete(
                {
                    userId: deleted.paidBy,          // who paid
                    houseId: deleted.house,
                    amountCents: deleted.amountCents,
                    date: deleted.date,
                    category: deleted.category,
                    // if you add tags/source on Cost later:
                    // tags: deleted.tags ?? [],
                    // source: deleted.source ?? undefined,
                },
                session,
                false
            );

            await session.commitTransaction();
        } catch (error) {
            await session.abortTransaction();
            throw error;
        } finally {
            session.endSession();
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

    // cursor support for mobile 
    decodeCursor(cursor?: string): { lastId?: string } {
        if (!cursor) return {};

        if (Types.ObjectId.isValid(cursor)) return { lastId: cursor };

        try {
            const json = Buffer.from(cursor, "base64").toString("utf8");
            const parsed = JSON.parse(json);
            if (parsed?.lastId && Types.ObjectId.isValid(parsed.lastId)) {
                return { lastId: parsed.lastId };
            }
        } catch {
            // ignore
        }
        return {};
    }

    encodeCursor(lastId: string) {
        return Buffer.from(JSON.stringify({ lastId }), "utf8").toString("base64");
    }

    private encodeCursorDateId(lastId: string, lastDate: Date) {
        return Buffer.from(
            JSON.stringify({
                lastId,
                lastDateIso: lastDate.toISOString(),
            }),
            "utf8"
        ).toString("base64");
    }

    private decodeCursorDateId(
        cursor?: string
    ): { lastId?: string; lastDateIso?: string } {
        if (!cursor) return {};

        // Reject raw ObjectId for this endpoint
        if (Types.ObjectId.isValid(cursor)) return {};

        try {
            const raw = Buffer.from(cursor, "base64").toString("utf8");
            const parsed = JSON.parse(raw);

            const lastId = parsed?.lastId;
            const lastDateIso = parsed?.lastDateIso;

            if (!lastId || !Types.ObjectId.isValid(lastId)) return {};
            if (!lastDateIso) return {};

            const d = new Date(lastDateIso);
            if (!Number.isFinite(d.getTime())) return {};

            return { lastId, lastDateIso };
        } catch {
            return {};
        }
    }
}
