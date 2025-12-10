import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Cost } from 'src/modules/cost/cost.model';
import * as moment from 'moment-timezone';
import { IUser } from 'src/modules/users/user/users.interface';
import { Billing } from '../billing.model';
import { BillingFrequency } from '../billing.interface';
import { AddBillingDto, EditBillingDto } from '../billing.validation';
import { House } from 'src/modules/house/house.model';
import { toCents } from 'src/utils';
import { CommonService } from 'src/common/services/common.service';

@Injectable()
export class BillingService {

    constructor(
        @InjectModel(Billing.name) private readonly billingModel: Model<Billing>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly commonService: CommonService,
    ) { }

    async getBillings(
        page: number,
        limit: number,
        filter: any,
        user: IUser,
    ) {
        page = page || 1;
        limit = limit || 10;
        const skip = (page - 1) * limit;

        let {
            frequency,
            paidBy,
            isActive,
            from,
            to,
            sortBy,
            sortOrder,
        } = filter;

        // Parse date range (on startDate) similar to costs
        if (from) {
            from = moment
                .tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE)
                .startOf('day')
                .toDate();
        }
        if (to) {
            to = moment
                .tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE)
                .endOf('day')
                .toDate();
        }

        const today = moment.tz(DEFAULT_TIMEZONE);

        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        // date window on startDate
        if (from) {
            searchCond.push({ startDate: { $gte: from } });
        }
        if (to) {
            searchCond.push({ startDate: { $lte: to } });
        }

        if (frequency) {
            searchCond.push({ frequency });
        }

        if (paidBy) {
            searchCond.push({ paidBy: new Types.ObjectId(paidBy) });
        }

        if (typeof isActive === 'boolean' || isActive === 'true' || isActive === 'false') {
            const bool =
                typeof isActive === 'boolean' ? isActive : isActive === 'true';
            searchCond.push({ isActive: bool });
        }

        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
                house: new Types.ObjectId(user.house),
            },
        };

        const [res] = await this.billingModel.aggregate([
            matchStage,
            {
                // same userShare logic as costs, in case billing is shared
                $addFields: {
                    userShare: {
                        $cond: {
                            if: { $in: [new Types.ObjectId(user._id), '$sharedBy'] },
                            then: {
                                $round: [
                                    {
                                        $divide: [
                                            { $divide: ['$amountCents', 100] },
                                            { $size: '$sharedBy' },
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
                    startDate: 1,
                    frequency: 1,
                    isActive: 1,
                    nextRunAt: 1,
                    // expose dollars to UI
                    amount: { $round: [{ $divide: ['$amountCents', 100] }, 2] },
                    amountCents: 1,
                    userShare: 1,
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
                        { $sort: sortBy ? { [sortBy]: sortOrder } : { _id: -1 } },
                        { $skip: skip },
                        { $limit: limit },
                        {
                            $group: {
                                _id: null,
                                totalUserShare: { $sum: { $ifNull: ['$userShare', 0] } },
                                totalAmountCents: {
                                    $sum: { $ifNull: ['$amountCents', 0] },
                                },
                            },
                        },
                        {
                            $project: {
                                _id: 0,
                                totalUserShare: { $round: ['$totalUserShare', 2] },
                                totalAmount: {
                                    $round: [{ $divide: ['$totalAmountCents', 100] }, 2],
                                },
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

    async getSingleBilling(billingId: string, user: IUser) {
        const billing = await this.billingModel
            .findOne({
                _id: new Types.ObjectId(billingId),
                house: new Types.ObjectId(user.house),
            })
            .populate('paidBy', 'name email')
            .populate('addedBy', 'name email')
            .populate('updatedBy', 'name email')
            .populate('sharedBy', 'name email');

        if (!billing) throw new Error('Billing not found');

        // user share in dollars to 2dp (same logic as cost)
        const included = billing.sharedBy.some(u =>
            new Types.ObjectId(u._id).toString() ===
            new Types.ObjectId(user._id).toString()
        );

        const amountDollars = +(billing.amountCents / 100).toFixed(2);

        const userShare = included
            ? +((billing.amountCents / 100) / billing.sharedBy.length).toFixed(2)
            : 0;

        return {
            ...billing.toObject(),
            amount: amountDollars, // expose dollars
            userShare,
        };
    }

    // async addBilling(body: AddBillingDto, user: IUser) {

    //     const session = await this.connection.startSession();

    //     try {
    //         session.startTransaction();

    //         const houseId = new Types.ObjectId(user.house);
    //         const currentUserId = new Types.ObjectId(user._id);
    //         const paidById = new Types.ObjectId(body.paidBy);
    //         const sharedByIds = body.sharedBy.map((id) => new Types.ObjectId(id));

    //         // 1) validate everyone is in this house
    //         const houseOk = await this.houseModel
    //             .exists({
    //                 _id: houseId,
    //                 members: { $all: [currentUserId, paidById, ...sharedByIds] },
    //             })
    //             .session(session);

    //         if (!houseOk) {
    //             throw new Error('Invalid request: one or more users are not members of this house');
    //         }

    //         // 2) money: dollars -> cents
    //         const amountCents = toCents(body.amount);

    //         // 3) normalize dates using your timezone
    //         const tz = DEFAULT_TIMEZONE;

    //         const today = moment.tz(tz).startOf('day');

    //         const start = moment.tz(body.startDate, tz).startOf('day');
    //         if (!start.isValid()) {
    //             throw new Error('Invalid startDate');
    //         }

    //         let end: moment.Moment | null = null;
    //         if (body.endDate) {
    //             end = moment.tz(body.endDate, tz).endOf('day');
    //             if (!end.isValid()) {
    //                 throw new Error('Invalid endDate');
    //             }
    //             if (end.isBefore(start, 'day')) {
    //                 throw new Error('End date cannot be before start date');
    //             }
    //         }

    //         // Whole range is in the past
    //         if (end && end.isBefore(today, 'day')) {
    //             throw new Error('End date is already in the past; no future runs possible');
    //         }

    //         // 4) anchors for monthly/yearly recurrence
    //         const anchorDayOfMonth = start.date(); // 1..31
    //         const anchorMonth: number | null =
    //             body.frequency === BillingFrequency.yearly ? start.month() + 1 : null; // 1..12 or null

    //         // helper: advance one period from a given date using anchor rules
    //         const advanceOne = (d: moment.Moment): moment.Moment => {
    //             if (body.frequency === BillingFrequency.weekly) {
    //                 return d.clone().add(1, 'week');
    //             }

    //             if (body.frequency === BillingFrequency.monthly) {
    //                 const next = d.clone().add(1, 'month');
    //                 const daysInMonth = next.daysInMonth();
    //                 const day = Math.min(anchorDayOfMonth, daysInMonth);
    //                 return next.date(day);
    //             }

    //             if (body.frequency === BillingFrequency.yearly) {
    //                 if (anchorMonth == null) {
    //                     throw new Error('anchorMonth missing for yearly billing');
    //                 }

    //                 const year = d.year() + 1;
    //                 const monthIndex = anchorMonth - 1; // 0..11

    //                 const temp = moment.tz({ year, month: monthIndex, day: 1 }, tz);
    //                 const daysInMonth = temp.daysInMonth();
    //                 const day = Math.min(anchorDayOfMonth, daysInMonth);
    //                 return temp.date(day);
    //             }

    //             return d.clone();
    //         };

    //         // 5) compute: shouldChargeToday + nextRunAt
    //         let shouldChargeToday = false;
    //         let nextRunAtMoment: moment.Moment | null = null;

    //         if (start.isAfter(today, 'day')) {
    //             // starts in future
    //             shouldChargeToday = false;
    //             nextRunAtMoment = start.clone();
    //         } else if (start.isSame(today, 'day')) {
    //             // starts today
    //             shouldChargeToday = true;
    //             nextRunAtMoment = advanceOne(start);
    //         } else {
    //             // start in the past
    //             let cursor = start.clone();
    //             let todayIsOccurrence = false;
    //             let nextCandidate: moment.Moment | null = null;

    //             for (let i = 0; i < 500; i++) {
    //                 const next = advanceOne(cursor);

    //                 if (next.isSame(today, 'day')) {
    //                     todayIsOccurrence = true;
    //                 }

    //                 if (next.isAfter(today, 'day')) {
    //                     nextCandidate = next;
    //                     break;
    //                 }

    //                 cursor = next;
    //             }

    //             if (!nextCandidate) {
    //                 throw new Error('Failed to compute nextRunAt');
    //             }

    //             shouldChargeToday = todayIsOccurrence;
    //             nextRunAtMoment = nextCandidate;
    //         }

    //         // respect endDate for future runs
    //         let isActive = true;
    //         if (end && nextRunAtMoment && nextRunAtMoment.isAfter(end, 'day')) {
    //             isActive = false;
    //             nextRunAtMoment = end.clone().endOf('day');
    //         }

    //         // 6) build billing doc
    //         const billing = new this.billingModel({
    //             name: body.name,
    //             amountCents,
    //             frequency: body.frequency,
    //             startDate: start.toDate(),
    //             nextRunAt: nextRunAtMoment.toDate(),
    //             lastRunAt: shouldChargeToday ? today.toDate() : null,
    //             endDate: end ? end.toDate() : null,
    //             anchorDayOfMonth,
    //             anchorMonth, // null for weekly/monthly
    //             isActive,
    //             paidBy: paidById,
    //             sharedBy: sharedByIds,
    //             files: body.files || [],
    //             notes: body.notes || null,
    //             addedBy: currentUserId,
    //             updatedBy: currentUserId,
    //             house: houseId,
    //         });

    //         await billing.save({ session });

    //         // 7) if we determined we should charge today, create Cost now
    //         if (shouldChargeToday) {
    //             const cost = new this.costModel({
    //                 _id: new Types.ObjectId(),
    //                 name: billing.name,
    //                 date: today.toDate(),
    //                 paidBy: billing.paidBy,
    //                 addedBy: currentUserId,
    //                 updatedBy: currentUserId,
    //                 sharedBy: billing.sharedBy,
    //                 amountCents: billing.amountCents,
    //                 house: billing.house,
    //                 files: billing.files,
    //                 notes: billing.notes,
    //             });

    //             await cost.save({ session });

    //             await this.balanceService.applyForAdd(
    //                 {
    //                     house: cost.house,
    //                     paidBy: cost.paidBy,
    //                     sharedBy: cost.sharedBy as any,
    //                     amountCents: cost.amountCents,
    //                 },
    //                 session,
    //             );

    //             await this.balanceService.compactHouseBalances(user.house, session);

    //             await this.analyticsService.onAdd(
    //                 {
    //                     house: cost.house,
    //                     paidBy: cost.paidBy,
    //                     date: cost.date,
    //                     amountCents: cost.amountCents,
    //                 },
    //                 session,
    //             );
    //         }

    //         await session.commitTransaction();
    //         return billing;
    //     } catch (err) {
    //         await session.abortTransaction();
    //         throw err;
    //     } finally {
    //         session.endSession();
    //     }
    // }

    async addBilling(body: AddBillingDto, user: IUser) {
        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            const houseId = new Types.ObjectId(user.house);
            const currentUserId = new Types.ObjectId(user._id);
            const paidById = new Types.ObjectId(body.paidBy);
            const sharedByIds = body.sharedBy.map((id) => new Types.ObjectId(id));

            // 1) validate everyone is in this house
            const houseOk = await this.houseModel
                .exists({
                    _id: houseId,
                    members: { $all: [currentUserId, paidById, ...sharedByIds] },
                })
                .session(session);

            if (!houseOk) {
                throw new Error("Invalid request: one or more users are not members of this house");
            }

            // 2) money: dollars -> cents
            const amountCents = toCents(body.amount);

            // 3) normalize dates using timezone
            const tz = DEFAULT_TIMEZONE;

            const today = moment.tz(tz).startOf("day");

            const start = moment.tz(body.startDate, tz).startOf("day");
            if (!start.isValid()) throw new Error("Invalid startDate");

            let end: moment.Moment | null = null;
            if (body.endDate) {
                end = moment.tz(body.endDate, tz).endOf("day");
                if (!end.isValid()) throw new Error("Invalid endDate");
                if (end.isBefore(start, "day")) throw new Error("End date cannot be before start date");
            }

            // Entire range already expired
            if (end && end.isBefore(today, "day")) {
                throw new Error("End date is already in the past; no future runs possible");
            }

            // 4) anchors for recurrence
            const anchorDayOfMonth = start.date(); // 1..31
            const baseMonthIndex = start.month(); // 0..11 for yearly

            // -------- VALIDATE endDate >= first recurrence --------
            if (end) {
                const computeFirstAfterStart = (): moment.Moment => {
                    if (body.frequency === BillingFrequency.weekly) {
                        return start.clone().add(1, "week");
                    }

                    if (body.frequency === BillingFrequency.monthly) {
                        const next = start.clone().add(1, "month");
                        const days = next.daysInMonth();
                        return next.date(Math.min(anchorDayOfMonth, days));
                    }

                    if (body.frequency === BillingFrequency.yearly) {
                        const year = start.year() + 1;
                        const temp = moment.tz(
                            { year, month: baseMonthIndex, day: 1 },
                            tz
                        );
                        const days = temp.daysInMonth();
                        return temp.date(Math.min(anchorDayOfMonth, days));
                    }

                    return start.clone();
                };

                const firstRecurrence = computeFirstAfterStart();

                if (end.isBefore(firstRecurrence, "day")) {
                    throw new Error(
                        `End date must be greater than first recurrence date: ${firstRecurrence.format("YYYY-MM-DD")}`
                    );
                }
            }
            // -------------------------------------------------------

            // recurrence step function
            const advanceOne = (d: moment.Moment): moment.Moment => {
                if (body.frequency === BillingFrequency.weekly) {
                    return d.clone().add(1, "week");
                }

                if (body.frequency === BillingFrequency.monthly) {
                    const next = d.clone().add(1, "month");
                    const days = next.daysInMonth();
                    return next.date(Math.min(anchorDayOfMonth, days));
                }

                if (body.frequency === BillingFrequency.yearly) {
                    const year = d.year() + 1;
                    const temp = moment.tz(
                        { year, month: baseMonthIndex, day: 1 },
                        tz
                    );
                    const days = temp.daysInMonth();
                    return temp.date(Math.min(anchorDayOfMonth, days));
                }

                return d.clone();
            };

            // 5) compute nextRunAt
            let nextRunAtMoment: moment.Moment | null = null;

            if (start.isAfter(today, "day")) {
                nextRunAtMoment = start.clone();
            } else if (start.isSame(today, "day")) {
                nextRunAtMoment = start.clone();
            } else {
                // start < today → find the next after today
                let cursor = start.clone();

                for (let i = 0; i < 500; i++) {
                    const candidate = advanceOne(cursor);
                    if (candidate.isAfter(today, "day")) {
                        nextRunAtMoment = candidate;
                        break;
                    }
                    cursor = candidate;
                }

                if (!nextRunAtMoment) throw new Error("Failed to compute nextRunAt");
            }

            // respect end date for future runs
            let isActive = true;
            if (end && nextRunAtMoment.isAfter(end, "day")) {
                isActive = false;
                nextRunAtMoment = end.clone().endOf("day");
            }

            if (!nextRunAtMoment) throw new Error("nextRunAt could not be computed");

            // 6) build billing document
            const billing = new this.billingModel({
                name: body.name,
                amountCents,
                frequency: body.frequency,
                startDate: start.toDate(),
                nextRunAt: nextRunAtMoment.toDate(),
                lastRunAt: null,
                endDate: end ? end.toDate() : null,
                anchorDayOfMonth,
                baseMonthIndex,
                isActive,
                paidBy: paidById,
                sharedBy: sharedByIds,
                files: body.files || [],
                notes: body.notes || null,
                addedBy: currentUserId,
                updatedBy: currentUserId,
                house: houseId,
            });

            await billing.save({ session });

            await session.commitTransaction();
            return billing;

        } catch (err) {
            await session.abortTransaction();
            throw err;
        } finally {
            session.endSession();
        }
    }

    async editBilling(billingId: string, body: EditBillingDto, user: IUser) {
        const session = await this.connection.startSession();

        try {
            session.startTransaction();

            const houseId = new Types.ObjectId(user.house);
            const currentUserId = new Types.ObjectId(user._id);

            // 1) load billing scoped to this house
            const billing = await this.billingModel
                .findOne({
                    _id: new Types.ObjectId(billingId),
                    house: houseId,
                })
                .session(session);

            if (!billing) {
                throw new Error('Invalid request');
            }

            // 2) figure out effective paidBy / sharedBy to validate membership
            const targetPaidBy = body.paidBy
                ? new Types.ObjectId(body.paidBy)
                : (billing.paidBy as Types.ObjectId);

            const targetSharedBy: Types.ObjectId[] = body.sharedBy
                ? body.sharedBy.map((id) => new Types.ObjectId(id))
                : (billing.sharedBy as Types.ObjectId[]);

            const houseOk = await this.houseModel
                .exists({
                    _id: houseId,
                    members: { $all: [currentUserId, targetPaidBy, ...targetSharedBy] },
                })
                .session(session);

            if (!houseOk) {
                throw new Error(
                    'Invalid request: one or more users are not members of this house',
                );
            }

            const sanitizedBody: EditBillingDto = { ...body };
            delete (sanitizedBody as any).startDate;
            delete (sanitizedBody as any).frequency;

            // 3) build minimal update object from DTO (same pattern as editCost)
            const updateDto: any = this.commonService.buildUpdateFields<EditBillingDto>(sanitizedBody, billing as any);

            if (!updateDto) {
                throw new Error('No fields to update');
            }

            // 4) normalize amount -> amountCents
            if (updateDto.amount != null) {
                updateDto.amountCents = toCents(updateDto.amount);
                delete updateDto.amount;
            }

            // 5) normalize paidBy / sharedBy to ObjectId
            if (updateDto.paidBy) {
                updateDto.paidBy = new Types.ObjectId(updateDto.paidBy);
            }

            if (updateDto.sharedBy) {
                updateDto.sharedBy = updateDto.sharedBy.map(
                    (id: string) => new Types.ObjectId(id),
                );
            }

            // 6) normalize and validate endDate (if provided)
            if (updateDto.endDate) {
                const tz = DEFAULT_TIMEZONE;
                const today = moment.tz(tz).startOf('day');

                const end = moment.tz(updateDto.endDate, tz).startOf('day');
                if (!end.isValid()) {
                    throw new Error('Invalid endDate');
                }

                // simple rule: endDate must be strictly in the future
                if (end.isSameOrBefore(today, 'day')) {
                    throw new Error('End date must be in the future');
                }

                // also make sure endDate is not before original startDate
                const start = moment.tz(billing.startDate, tz).startOf('day');
                if (end.isBefore(start, 'day')) {
                    throw new Error('End date cannot be before start date');
                }

                updateDto.endDate = end.toDate();
            }

            // 7) apply updates
            Object.assign(billing, updateDto, {
                updatedBy: currentUserId,
                updatedAt: new Date(),
            });
            console.log(updateDto);
            return;

            await billing.save({ session });
            await session.commitTransaction();

            return billing;
        } catch (err) {
            await session.abortTransaction();
            throw err;
        } finally {
            session.endSession();
        }
    }

    async deleteBilling(billingId: string, user: IUser) {
        const houseId = new Types.ObjectId(user.house);

        const deleted = await this.billingModel.findOneAndDelete({
            _id: new Types.ObjectId(billingId),
            house: houseId,
        });

        if (!deleted) {
            throw new Error("Invalid request");
        }

        return;
    }
}