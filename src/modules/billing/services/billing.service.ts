import { pageLimit } from 'src/common/utils/page-limit';
import { pageNumber, pageSort, queryObjectId, queryText } from 'src/common/utils/query';
import { canChangeShared, NOT_YOURS_TO_CHANGE } from 'src/common/utils/can-change';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Cost } from 'src/modules/cost/cost.model';
import * as moment from 'moment-timezone';
import { firstBillDateFrom } from '../bill-schedule';
import { inTransaction } from 'src/common/utils/transaction';
import { IUser } from 'src/modules/users/user/users.interface';
import { Billing } from '../billing.model';
import { BillingFrequency } from '../billing.interface';
import { AddBillingDto, EditBillingDto } from '../billing.validation';
import { House } from 'src/modules/house/house.model';
import { toCents } from 'src/utils';
import { CommonService } from 'src/common/services/common.service';
import { NotificationService } from 'src/modules/notification/services/notification.service';

type BillingCursorPayload = {
    lastId: string
    lastValue: string | number
    sortBy: "nextRunAt" | "startDate" | "amount" | "name"
    sortOrder: 1 | -1
}

// Same rule as costs: a bill with only one person on it (they pay and only they share it) is personal, with
// no house. Only a bill shared with someone else belongs to a house.
const isPersonal = (paidBy: Types.ObjectId, sharedBy: Types.ObjectId[]) =>
    sharedBy.length === 1 && sharedBy[0].equals(paidBy);

// The bills a user can see: their house's bills, plus their own personal bills
const billScope = (user: IUser) => ({
    $or: [
        ...(user.house ? [{ house: new Types.ObjectId(user.house) }] : []),
        { house: null, paidBy: new Types.ObjectId(user._id) },
    ],
});

const NEED_HOUSE = 'Join a house to share bills with others.';

// Furthest ahead a bill can start (or next charge), and end
const LATEST_START = 'A bill can start at most a year from today.';
const LATEST_END = 'A bill can end at most 10 years from today.';

@Injectable()
export class BillingService {

    constructor(
        private readonly notify: NotificationService,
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
        page = pageNumber(page);
        limit = pageLimit(limit);
        const skip = (page - 1) * limit;

        let {
            isActive,
            from,
            to,
            sortBy,
            sortOrder,
        } = filter;
        // a bad id or a filter that isn't plain text is turned down (400), not passed to the database
        const paidBy = queryObjectId(filter.paidBy);
        const frequency = queryText(filter.frequency);
        // only these fields can be sorted on (anything else: newest first)
        const sort = pageSort(sortBy, sortOrder, { nextRunAt: 'nextRunAt', startDate: 'startDate', amount: 'amountCents', name: 'name' });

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

        // Always restrict to THIS user's relevant billings
        searchCond.push({
            $or: [{ paidBy: new Types.ObjectId(user._id) }, { sharedBy: new Types.ObjectId(user._id) }],
        });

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
            searchCond.push({ paidBy });
        }

        if (typeof isActive === 'boolean' || isActive === 'true' || isActive === 'false') {
            const bool =
                typeof isActive === 'boolean' ? isActive : isActive === 'true';
            searchCond.push({ isActive: bool });
        }

        searchCond.push(billScope(user));
        const matchStage = {
            $match: {
                ...(searchCond.length && { $and: searchCond }),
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
                        { $sort: sort },
                        { $skip: skip },
                        { $limit: limit },
                    ],
                    total: [{ $count: 'total' }],
                    // totals across every bill that matches, not just this page
                    amounts: [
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

    async getBillingsCursor(limit: number, filter: any, user: IUser, cursor?: string) {
        limit = pageLimit(limit);

        let {
            isActive,
            from,
            to,
            sortBy = "nextRunAt",
            sortOrder = -1,
        } = filter;
        // a bad id or a filter that isn't plain text is turned down (400), not passed to the database
        const paidBy = queryObjectId(filter.paidBy);
        const frequency = queryText(filter.frequency);

        sortOrder = Number(sortOrder) === 1 ? 1 : -1;

        const sortFieldMap = {
            nextRunAt: "nextRunAt",
            startDate: "startDate",
            amount: "amountCents",
            name: "name",
        } as const;

        const sortField = sortFieldMap[sortBy as keyof typeof sortFieldMap] ?? "nextRunAt";

        // Date parsing
        if (from)
            from = moment.tz(from, "YYYY-MM-DD", DEFAULT_TIMEZONE).startOf("day").toDate();

        if (to)
            to = moment.tz(to, "YYYY-MM-DD", DEFAULT_TIMEZONE).endOf("day").toDate();

        const today = moment.tz(DEFAULT_TIMEZONE);
        if (!from && to) from = today.startOf("day").toDate();
        if (from && !to) to = today.endOf("day").toDate();

        const searchCond: any[] = [];

        searchCond.push(billScope(user));

        if (frequency) searchCond.push({ frequency });
        if (paidBy) searchCond.push({ paidBy });
        // if (isActive !== undefined) searchCond.push({ isActive });

        if (from) searchCond.push({ startDate: { $gte: from } });
        if (to) searchCond.push({ startDate: { $lte: to } });

        // cursor
        const decoded = this.decodeBillingCursor(cursor);

        if (
            decoded &&
            decoded.sortBy === sortBy &&
            decoded.sortOrder === sortOrder &&
            decoded.lastId &&
            decoded.lastValue !== undefined
        ) {
            const lastObjId = new Types.ObjectId(decoded.lastId);

            let lastValue: any = decoded.lastValue;

            if (sortField === "nextRunAt" || sortField === "startDate") {
                const d = new Date(String(decoded.lastValue));
                if (Number.isFinite(d.getTime())) lastValue = d;
                else lastValue = null;
            }

            if (sortField === "amountCents") {
                const n = Number(decoded.lastValue);
                if (Number.isFinite(n)) lastValue = n;
                else lastValue = null;
            }

            if (sortField === "name") {
                lastValue = String(decoded.lastValue);
            }

            if (lastValue !== null) {
                searchCond.push(
                    sortOrder === -1
                        ? {
                            $or: [
                                { [sortField]: { $lt: lastValue } },
                                { [sortField]: lastValue, _id: { $lt: lastObjId } },
                            ],
                        }
                        : {
                            $or: [
                                { [sortField]: { $gt: lastValue } },
                                { [sortField]: lastValue, _id: { $gt: lastObjId } },
                            ],
                        }
                );
            }
        }

        const pipeline: any[] = [
            {
                $match: {
                    ...(searchCond.length ? { $and: searchCond } : {}),
                },
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    amountCents: 1,
                    amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
                    frequency: 1,
                    // For the app's list rows: category icon, who pays, and your share
                    category: 1,
                    paidBy: 1,
                    sharedBy: 1,
                    startDate: 1,
                    nextRunAt: 1,
                    lastRunAt: 1,
                    endDate: 1,
                    isActive: 1,
                    createdAt: 1,
                    updatedAt: 1,
                    // The phone's tag for a bill it added: the list keeps the row it showed while saving in place
                    clientId: 1,
                    // With the notes the row has every field of the edit sheet, so it opens without waiting
                    notes: 1,
                },
            },
            { $sort: { [sortField]: sortOrder, _id: sortOrder } },
            { $limit: limit + 1 },
        ];

        const agg = this.billingModel.aggregate(pipeline);

        if (sortField === "name") {
            agg.collation({ locale: "en", strength: 2 });
        }

        const data = await agg;

        const hasMore = data.length > limit;
        const sliced = hasMore ? data.slice(0, limit) : data;
        const lastRow = sliced.length ? sliced[sliced.length - 1] : null;

        const cursorLastValue =
            lastRow && (sortField === "nextRunAt" || sortField === "startDate")
                ? new Date(lastRow[sortField]).toISOString()
                : lastRow
                    ? lastRow[sortField]
                    : null;

        return {
            data: sliced,
            nextCursor: lastRow
                ? this.encodeBillingCursor({
                    lastId: String(lastRow._id),
                    lastValue: cursorLastValue,
                    sortBy,
                    sortOrder,
                })
                : null,
            hasMore,
        };
    }

    async getSingleBilling(billingId: string, user: IUser) {
        const billing = await this.billingModel
            .findOne({ _id: new Types.ObjectId(billingId), ...billScope(user) })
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
        // One transaction, run again if it clashes (a double tap sending the same bill twice at once: the
        // second run then finds the first one by its tag and returns it)
        let fresh = false;
        try {
          const saved = await inTransaction(this.connection, async (session) => {
            fresh = false;

            const currentUserId = new Types.ObjectId(user._id);

            // Sent again (the first answer got lost, or "Try again"): you already added this one
            if (body.clientId) {
                const seen = await this.billingModel
                    .findOne({ addedBy: currentUserId, clientId: body.clientId })
                    .session(session);
                if (seen) return seen;
            }

            // Left out = only you
            const paidById = body.paidBy ? new Types.ObjectId(body.paidBy) : currentUserId;
            const sharedByIds = body.sharedBy?.length ? body.sharedBy.map((id) => new Types.ObjectId(id)) : [paidById];
            const personal = isPersonal(paidById, sharedByIds);

            // A bill just for one person is that person's own: only they can add it (a housemate can't put a
            // bill into someone else's private spending, where they couldn't even see it to undo it)
            if (personal && !paidById.equals(currentUserId)) {
                throw new Error("A bill just for one person can only be added by them.");
            }

            // 1) validate everyone is in this house (no house: it must be just yours)
            if (!user.house) {
                if (!personal || !paidById.equals(currentUserId)) throw new Error(NEED_HOUSE);
            } else {
                const houseOk = await this.houseModel
                    .exists({
                        _id: new Types.ObjectId(user.house),
                        members: { $all: [currentUserId, paidById, ...sharedByIds] },
                    })
                    .session(session);

                if (!houseOk) {
                    throw new Error(
                        "Someone on this isn't in the house any more. Refresh and try again.",
                    );
                }
            }
            const houseId = personal ? null : new Types.ObjectId(user.house);

            // 2) dollars -> cents
            const amountCents = toCents(body.amount);

            // 3) normalize dates using timezone
            const tz = DEFAULT_TIMEZONE;
            const today = moment.tz(tz).startOf('day');

            const start = moment.tz(body.startDate, tz).startOf('day');
            if (!start.isValid()) {
                throw new Error('Invalid startDate');
            }

            // ❗ New rule: startDate cannot be in the past
            if (start.isBefore(today, 'day')) {
                throw new Error('Start date cannot be in the past');
            }
            if (start.isAfter(today.clone().add(1, 'year'), 'day')) {
                throw new Error(LATEST_START);
            }

            let end: moment.Moment | null = null;
            if (body.endDate) {
                end = moment.tz(body.endDate, tz).endOf('day');
                if (!end.isValid()) {
                    throw new Error('Invalid endDate');
                }
                if (end.isBefore(start, 'day')) {
                    throw new Error('End date cannot be before start date');
                }
                if (end.isAfter(today.clone().add(10, 'years'), 'day')) {
                    throw new Error(LATEST_END);
                }
            }

            // 4) anchors for recurrence
            const anchorDayOfMonth = start.date(); // 1..31
            const anchorMonth =
                body.frequency === BillingFrequency.yearly
                    ? start.month() + 1 // 1..12
                    : null;

            // Optional: keep your "end must allow at least 1 recurrence" guard
            if (end) {
                const computeFirstAfterStart = (): moment.Moment => {
                    if (body.frequency === BillingFrequency.weekly) {
                        return start.clone().add(1, 'week');
                    }

                    if (body.frequency === BillingFrequency.monthly) {
                        const next = start.clone().add(1, 'month');
                        const days = next.daysInMonth();
                        return next.date(Math.min(anchorDayOfMonth, days));
                    }

                    if (body.frequency === BillingFrequency.yearly) {
                        const year = start.year() + 1;
                        const monthIndex = (anchorMonth ?? (start.month() + 1)) - 1; // 0..11

                        const temp = moment.tz(
                            { year, month: monthIndex, day: 1 },
                            tz,
                        );
                        const days = temp.daysInMonth();
                        return temp.date(Math.min(anchorDayOfMonth, days));
                    }

                    return start.clone();
                };

                const firstRecurrence = computeFirstAfterStart();
                if (end.isBefore(firstRecurrence, 'day')) {
                    throw new Error(
                        `End date must be greater than first recurrence date: ${firstRecurrence.format(
                            'YYYY-MM-DD',
                        )}`,
                    );
                }
            }

            // 5) nextRunAt is now trivial:
            // - start = today  -> first charge today (cron sees it on the next run for today)
            // - start > today  -> first charge at startDate
            const nextRunAtMoment = start.clone();

            // "Set false to create it as paused": a paused bill isn't charged until it's started again
            let isActive = body.isActive !== false;
            if (end && nextRunAtMoment.isAfter(end, 'day')) {
                // edge defensive, should not happen if above checks are correct
                isActive = false;
            }

            // 6) build billing document
            const billing = new this.billingModel({
                name: body.name,
                amountCents,
                category: body.category,
                frequency: body.frequency,
                startDate: start.toDate(),
                nextRunAt: nextRunAtMoment.toDate(),
                lastRunAt: null,
                endDate: end ? end.toDate() : null,
                anchorDayOfMonth,
                anchorMonth, // null for weekly/monthly
                isActive,
                paidBy: paidById,
                sharedBy: sharedByIds,
                files: body.files || [],
                notes: body.notes || null,
                addedBy: currentUserId,
                updatedBy: currentUserId,
                house: houseId,
                ...(body.clientId ? { clientId: body.clientId } : {}),
            });

            await billing.save({ session });
            fresh = true;
            return billing;
          });
          if (fresh) this.notify.billAdded(user, saved as any);
          return saved;
        } catch (err: any) {
            // the same tag saved by the other tap in the same instant: that one is this bill
            if (err?.code === 11000 && body.clientId) {
                const seen = await this.billingModel.findOne({ addedBy: new Types.ObjectId(user._id), clientId: body.clientId });
                if (seen) return seen;
            }
            throw err;
        }
    }

    async editBilling(billingId: string, body: EditBillingDto, user: IUser) {
        // One transaction, run again from the start if it clashes (two people editing it at once, or the
        // hourly charge running at that moment): everything below is worked out afresh each time
        let before: any = null;
        const saved = await inTransaction(this.connection, async (session) => {

            const currentUserId = new Types.ObjectId(user._id);

            // 1) load a bill of this house, or one of your personal bills
            const billing = await this.billingModel
                .findOne({ _id: new Types.ObjectId(billingId), ...billScope(user) })
                .session(session);

            if (!billing) {
                throw new Error('Invalid request');
            }
            if (!canChangeShared(billing as any, user)) throw new Error(NOT_YOURS_TO_CHANGE);

            // 2) figure out effective paidBy / sharedBy to validate membership
            const targetPaidBy = body.paidBy
                ? new Types.ObjectId(body.paidBy)
                : (billing.paidBy as Types.ObjectId);

            const targetSharedBy: Types.ObjectId[] = body.sharedBy
                ? body.sharedBy.map((id) => new Types.ObjectId(id))
                : (billing.sharedBy as Types.ObjectId[]);

            // Only people being newly added must be house members (same rule as editing a cost)
            const alreadyOn = new Set(
                [billing.paidBy as Types.ObjectId, ...(billing.sharedBy as Types.ObjectId[])].map((id) => id.toString()),
            );
            const newcomers = [targetPaidBy, ...targetSharedBy].filter((id) => !alreadyOn.has(id.toString()));

            // Sharing it with someone else makes it a house bill; down to one person makes it personal
            const nextPersonal = isPersonal(targetPaidBy, targetSharedBy);
            // Down to one person makes it that person's own bill: only they can do that (see addBilling)
            if (nextPersonal && !targetPaidBy.equals(currentUserId)) {
                throw new Error("A bill just for one person can only be theirs. Ask them to change it, or keep someone else on it.");
            }
            if (!user.house) {
                if (!nextPersonal || !targetPaidBy.equals(currentUserId)) throw new Error(NEED_HOUSE);
            } else {
                const houseOk = await this.houseModel
                    .exists({
                        _id: new Types.ObjectId(user.house),
                        members: { $all: [currentUserId, ...newcomers] },
                    })
                    .session(session);

                if (!houseOk) {
                    throw new Error(
                        "Someone on this isn't in the house any more. Refresh and try again.",
                    );
                }
            }
            const nextHouse = nextPersonal ? null : new Types.ObjectId(user.house);

            before = {
                _id: billing._id,
                name: billing.name,
                amountCents: billing.amountCents,
                paidBy: billing.paidBy,
                sharedBy: [...(billing.sharedBy as Types.ObjectId[])],
                frequency: billing.frequency,
                startDate: billing.startDate,
                endDate: billing.endDate,
                nextRunAt: billing.nextRunAt,
                isActive: billing.isActive,
            };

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
                if (end.isAfter(today.clone().add(10, 'years'), 'day')) {
                    throw new Error(LATEST_END);
                }

                // also make sure endDate is not before original startDate
                const start = moment.tz(billing.startDate, tz).startOf('day');
                if (end.isBefore(start, 'day')) {
                    throw new Error('End date cannot be before start date');
                }

                updateDto.endDate = end.toDate();
            }

            // 7) normalize and validate nextRunAt (if provided)
            if (updateDto.nextRunAt) {
                const tz = DEFAULT_TIMEZONE;
                const tomorrow = moment.tz(tz).startOf('day').add(1, 'day');

                const nextRun = moment.tz(updateDto.nextRunAt, tz).startOf('day');
                if (!nextRun.isValid()) {
                    throw new Error('Invalid nextRunAt');
                }

                if (nextRun.isBefore(tomorrow, 'day')) {
                    throw new Error('nextRunAt must be tomorrow or a future date');
                }
                if (nextRun.isAfter(moment.tz(tz).startOf('day').add(1, 'year'), 'day')) {
                    throw new Error(LATEST_START);
                }

                if (billing.endDate) {
                    const end = moment.tz(billing.endDate, tz).startOf('day');
                    if (nextRun.isAfter(end, 'day')) {
                        throw new Error('nextRunAt cannot be after endDate');
                    }
                }

                updateDto.nextRunAt = nextRun.toDate();
            }

            // 7b) started again after a pause: the charge dates it was paused for are skipped, not charged.
            // Its next charge is the first one from today on (today included).
            if (updateDto.isActive === true && !billing.isActive && !updateDto.nextRunAt && billing.nextRunAt) {
                const tz = DEFAULT_TIMEZONE;
                const today = moment.tz(tz).startOf('day');
                const next = firstBillDateFrom(billing as any, billing.nextRunAt, today, tz);
                const end = updateDto.endDate ?? billing.endDate;
                if (end && next.isAfter(moment.tz(end, tz).startOf('day'), 'day')) {
                    throw new Error('This bill has ended, so it can\'t be started again. Change its end date first.');
                }
                (updateDto as any).nextRunAt = next.toDate();
            }

            // 8) apply updates
            Object.assign(billing, updateDto, {
                house: nextHouse,
                updatedBy: currentUserId,
                updatedAt: new Date(),
            });

            await billing.save({ session });
            return billing;
        });
        this.notify.billEdited(user, before, saved as any);
        return saved;
    }

    async deleteBilling(billingId: string, user: IUser) {
        const existing = await this.billingModel.findOne({
            _id: new Types.ObjectId(billingId),
            ...billScope(user),
        }).lean();
        if (!existing) throw new Error("Invalid request");
        if (!canChangeShared(existing as any, user)) throw new Error(NOT_YOURS_TO_CHANGE);

        const deleted = await this.billingModel.findOneAndDelete({ _id: existing._id });

        if (!deleted) {
            throw new Error("Invalid request");
        }

        this.notify.billDeleted(user, deleted as any);
        return;
    }


    encodeBillingCursor(payload: BillingCursorPayload) {
        return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
    }

    decodeBillingCursor(cursor?: string): BillingCursorPayload | null {
        if (!cursor) return null;

        if (Types.ObjectId.isValid(cursor)) return null;

        try {
            const raw = Buffer.from(cursor, "base64").toString("utf8");
            const parsed = JSON.parse(raw);

            const lastId = parsed?.lastId;
            const lastValue = parsed?.lastValue;
            const sortBy = parsed?.sortBy;
            const sortOrder = parsed?.sortOrder;

            if (!lastId || !Types.ObjectId.isValid(lastId)) return null;
            if (lastValue === undefined || lastValue === null) return null;

            if (!["nextRunAt", "startDate", "amount", "name"].includes(sortBy))
                return null;

            if (![1, -1].includes(Number(sortOrder))) return null;

            return {
                lastId,
                lastValue,
                sortBy,
                sortOrder: Number(sortOrder) as 1 | -1,
            };
        } catch {
            return null;
        }
    }
}