import { pageLimit } from 'src/common/utils/page-limit';
import { canChangeShared, NOT_YOURS_TO_CHANGE } from 'src/common/utils/can-change';
import { formerMembers, isExitLocked, joinNames } from 'src/modules/house/services/house-exit.helper';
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
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { inTransaction } from 'src/common/utils/transaction';
import { toCents } from 'src/utils';
import { pageNumber, pageSort, queryObjectId, queryText } from 'src/common/utils/query';

type CursorPayload = {
    lastId: string;
    lastValue: string | number; // date stored as ISO string
    sortBy: "date" | "amount" | "name";
    sortOrder: 1 | -1;
};


// Payer's name for the list row, so someone who has since left the house still shows by name
const PAYER_NAME_STAGES: any[] = [
    { $lookup: { from: 'users', localField: 'paidBy', foreignField: '_id', as: '_payer', pipeline: [{ $project: { name: 1 } }] } },
    { $set: { paidByName: { $ifNull: [{ $first: '$_payer.name' }, null] } } },
    { $unset: '_payer' },
];

// Name of the house a past-house cost belongs to, for its list row
const PAST_HOUSE_NAME_STAGES: any[] = [
    { $lookup: { from: 'houses', localField: 'house', foreignField: '_id', as: '_house', pipeline: [{ $project: { name: 1 } }] } },
    { $set: { pastHouseName: { $cond: ['$pastHouse', { $ifNull: [{ $first: '$_house.name' }, null] }, null] } } },
    { $unset: ['_house', 'house'] },
];

// A cost with only one person on it (they paid and only they share it) is personal: it has no house and
// follows that person between houses. Only a cost shared with someone else belongs to a house.
const isPersonal = (paidBy: Types.ObjectId, sharedBy: Types.ObjectId[]) =>
    sharedBy.length === 1 && sharedBy[0].equals(paidBy);


// A single cost the user may open, edit or delete: any cost of their house, or one of their own personal costs
const costScope = (costId: string, user: IUser) => ({
    _id: new Types.ObjectId(costId),
    $or: [
        ...(user.house ? [{ house: new Types.ObjectId(user.house) }] : []),
        { house: null, paidBy: new Types.ObjectId(user._id) },
        // a cost from a house you've left, that you paid for or shared in: you still see it (read-only)
        {
            house: { $nin: [null, ...(user.house ? [new Types.ObjectId(user.house)] : [])] },
            $or: [{ paidBy: new Types.ObjectId(user._id) }, { sharedBy: new Types.ObjectId(user._id) }],
        },
    ],
});

// A cost from a house the user has since left (they paid for it or shared in it). The money on it was
// settled when they left, so it's read-only for them: only its name, category, date and notes can change.
const isPastHouseCost = (cost: { house?: any }, user: IUser) =>
    !!cost.house && String(cost.house) !== String(user.house ?? '');
const PAST_HOUSE_LOCKED =
    "This cost is from a house you've left, so its amount and who paid or shared can't change. You can still edit the name, category, date and notes.";

const NEED_HOUSE = 'Join a house to share costs with others.';
const ONLY_THEIR_OWN = 'A cost just for one person can only be added by them.';

// What you can sort the list by -> the stored field
const SORT_FIELDS = { date: 'date', amount: 'amountCents', name: 'name' };

// The costs in your list: ones you paid for or share in (from any house, or personal), plus ones you added
// for your current house even when you're not on them (so you can still fix a mistake you made adding it).
// Those rows come back with includesMe: false and a paidBy that isn't you.
const listScope = (user: IUser) => {
    const me = new Types.ObjectId(user._id);
    return {
        $or: [
            { paidBy: me },
            { sharedBy: me },
            ...(user.house ? [{ house: new Types.ObjectId(user.house), addedBy: me }] : []),
        ],
    };
};

// Your share of a cost in dollars, split exactly as balances split it (BalanceService splitEvenCents): every
// one gets the same whole cents, and the cents left over go one each to the first people in sharedBy.
// 0 when you're not on it.
const userShareExpr = (userId: any) => {
    const me = new Types.ObjectId(userId);
    const people = { $ifNull: ['$sharedBy', []] };
    const n = { $max: [1, { $size: people }] };
    const at = { $indexOfArray: [people, me] };
    return {
        $cond: {
            if: { $gte: [at, 0] },
            then: {
                $round: [
                    {
                        $divide: [
                            {
                                $add: [
                                    { $floor: { $divide: ['$amountCents', n] } },
                                    { $cond: [{ $lt: [at, { $mod: ['$amountCents', n] }] }, 1, 0] },
                                ],
                            },
                            100,
                        ],
                    },
                    2,
                ],
            },
            else: 0,
        },
    };
};

// The same, for one cost already loaded
const shareCents = (amountCents: number, sharedBy: any[], userId: any): number => {
    const ids = sharedBy.map((u) => String(u?._id ?? u));
    const at = ids.indexOf(String(userId));
    if (at < 0 || !ids.length) return 0;
    const base = Math.floor(amountCents / ids.length);
    return base + (at < amountCents - base * ids.length ? 1 : 0);
};

@Injectable()
export class CostService {

    constructor(
        private readonly notify: NotificationService,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly balanceService: BalanceService,
        private readonly userCostAnalyticsService: UserCostAnalyticsService,
        private readonly commonService: CommonService,
    ) { }

    async getCosts(page: number, limit: number, filter: any, user: IUser) {

        page = pageNumber(page);
        limit = pageLimit(limit);
        const skip = (page - 1) * limit;

        let { isOnlyUserCost, from, to, sortBy, sortOrder } = filter;
        // a bad id or a filter that isn't plain text is turned down (400), not passed to the database
        const paidBy = queryObjectId(filter.paidBy);
        const category = queryText(filter.category);
        const sort = pageSort(sortBy, sortOrder, SORT_FIELDS);

        // If from and to are provided, parse them; otherwise default to today
        if (from) from = moment.tz(from, 'YYYY-MM-DD', DEFAULT_TIMEZONE).startOf('day').toDate();
        if (to) to = moment.tz(to, 'YYYY-MM-DD', DEFAULT_TIMEZONE).endOf('day').toDate();

        const today = moment.tz(DEFAULT_TIMEZONE);

        if (!from && to) from = today.startOf('day').toDate();
        if (from && !to) to = today.endOf('day').toDate();

        const searchCond: any[] = [];

        // Always restrict to THIS user's relevant costs
        searchCond.push(listScope(user));

        if (from) {
            searchCond.push({ date: { $gte: from } });
        }
        if (to) {
            searchCond.push({ date: { $lte: to } });
        }
        if (paidBy) {
            searchCond.push({ paidBy });
        }
        if (isOnlyUserCost) {
            searchCond.push({ paidBy: new Types.ObjectId(user._id) });
        }
        if (category) {
            searchCond.push({ category });
        }

        const matchStage = {
            $match: {
                // every cost you paid for or shared in, including ones from a house you've left
                ...(searchCond.length && { $and: searchCond }),
            }
        };

        const [res] = await this.costModel.aggregate([
            matchStage,
            {
                $addFields: {
                    userShare: userShareExpr(user._id),
                }
            },
            {
                $project: {
                    _id: 1,
                    name: 1,
                    date: 1,
                    category: 1,
                    // expose dollars to UI
                    amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
                    amountCents: 1,
                    userShare: 1,
                    // For the list row: who paid, how many share it, and whether you're one of them
                    paidBy: 1,
                    sharedCount: { $size: { $ifNull: ["$sharedBy", []] } },
                    includesMe: { $in: [new Types.ObjectId(user._id), { $ifNull: ["$sharedBy", []] }] },
                }
            },
            {
                $facet: {
                    data: [
                        { $sort: sort },
                        { $skip: skip },
                        { $limit: limit },
                        ...PAYER_NAME_STAGES,
                    ],
                    total: [
                        { $count: "total" }
                    ],
                    // totals across every cost that matches, not just this page
                    amounts: [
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

    async getCostsCursor(limit: number, filter: any, user: IUser, cursor?: string) {
        limit = pageLimit(limit);
      
        let {
          isOnlyUserCost,
          from,
          to,
          sortBy = "date",
          sortOrder = -1,
        } = filter;
        // a bad id or a filter that isn't plain text is turned down (400), not passed to the database
        const paidBy = queryObjectId(filter.paidBy);
        const category = queryText(filter.category);
      
        sortOrder = Number(sortOrder) === 1 ? 1 : -1;
      
        const sortFieldMap = {
          date: "date",
          amount: "amountCents",
          name: "name",
        } as const;
      
        const sortField = sortFieldMap[sortBy as keyof typeof sortFieldMap] ?? "date";
      
        // Date parsing
        if (from)
          from = moment.tz(from, "YYYY-MM-DD", DEFAULT_TIMEZONE).startOf("day").toDate();
      
        if (to)
          to = moment.tz(to, "YYYY-MM-DD", DEFAULT_TIMEZONE).endOf("day").toDate();
      
        const today = moment.tz(DEFAULT_TIMEZONE);
        if (!from && to) from = today.startOf("day").toDate();
        if (from && !to) to = today.endOf("day").toDate();
      
        const searchCond: any[] = [];
      
        // user related
        searchCond.push(listScope(user));
      
        if (from) searchCond.push({ date: { $gte: from } });
        if (to) searchCond.push({ date: { $lte: to } });
      
        if (paidBy) searchCond.push({ paidBy });
        if (isOnlyUserCost) searchCond.push({ paidBy: new Types.ObjectId(user._id) });
        if (category && category !== "all") searchCond.push({ category });

        // ✅ cursor
        const decoded = this.decodeCursor(cursor);
      
        // ✅ If cursor sort doesn't match current sort, ignore it (client should reset cursor anyway)
        if (
          decoded &&
          decoded.sortBy === sortBy &&
          decoded.sortOrder === sortOrder &&
          decoded.lastId &&
          decoded.lastValue !== undefined
        ) {
          const lastObjId = new Types.ObjectId(decoded.lastId);
      
          // ✅ restore correct type for lastValue
          let lastValue: any = decoded.lastValue;
      
          if (sortField === "date") {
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
      
        // Who's in your house now: a house cost with anyone else on it (they've left) is locked
        const houseMembers: Types.ObjectId[] = user.house
          ? (((await this.houseModel.findById(user.house).select({ members: 1 }).lean()) as any)?.members ?? [])
          : [];

        const pipeline: any[] = [
          {
            $match: {
              // every cost you paid for or shared in, including ones from a house you've left
              ...(searchCond.length ? { $and: searchCond } : {}),
            },
          },
          {
            $addFields: {
              userShare: userShareExpr(user._id),
            },
          },
          {
            $project: {
              _id: 1,
              name: 1,
              date: 1,
              category: 1,
              amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
              amountCents: 1,
              userShare: 1,
              // For the list row: who paid, how many share it, and whether you're one of them
              paidBy: 1,
              sharedCount: { $size: { $ifNull: ["$sharedBy", []] } },
              _people: { $ifNull: ["$sharedBy", []] },
              includesMe: { $in: [new Types.ObjectId(user._id), { $ifNull: ["$sharedBy", []] }] },
              // The phone's tag for a cost it added: the list keeps the row it showed while saving in place
              clientId: 1,
              // Enough for the edit sheet to open filled in straight from the list, without waiting for the
              // full cost: who it's split with (ids), the notes, and who added and last changed it (ids)
              sharedBy: 1,
              notes: 1,
              addedBy: 1,
              updatedBy: 1,
              // from a house you've left: read-only, shown with that house's name
              house: 1,
              _exitLocked: { $ne: [{ $ifNull: ["$lockedAt", null] }, null] },
              pastHouse: {
                $and: [
                  { $ne: [{ $ifNull: ["$house", null] }, null] },
                  { $ne: ["$house", user.house ? new Types.ObjectId(user.house) : null] },
                ],
              },
            },
          },
          {
            // Locked: from a house you've left, or someone on it has left your house. Its amount, payer and
            // split can't change and it can't be deleted (that would hand someone gone a balance).
            $addFields: {
              locked: {
                $or: [
                  "$pastHouse",
                  // someone on it left and their share became a loan (stays locked if they come back)
                  { $and: [{ $ne: [{ $ifNull: ["$house", null] }, null] }, "$_exitLocked"] },
                  {
                    $and: [
                      { $ne: [{ $ifNull: ["$house", null] }, null] },
                      { $not: [{ $setIsSubset: [{ $setUnion: [["$paidBy"], { $ifNull: ["$_people", []] }] }, houseMembers] }] },
                    ],
                  },
                ],
              },
            },
          },
          { $unset: ["_people", "_exitLocked"] },
          { $sort: { [sortField]: sortOrder, _id: sortOrder } },
          { $limit: limit + 1 },
          ...PAYER_NAME_STAGES,
          ...PAST_HOUSE_NAME_STAGES,
        ];
      
        // ✅ name sorting should be case-insensitive-ish
        // If you want true iOS feel, apply collation only for name sort
        const agg = this.costModel.aggregate(pipeline);
        if (sortField === "name") {
          agg.collation({ locale: "en", strength: 2 });
        }
      
        const data = await agg;
      
        const hasMore = data.length > limit;
        const sliced = hasMore ? data.slice(0, limit) : data;
        const lastRow = sliced.length ? sliced[sliced.length - 1] : null;
      
        // ✅ store date as ISO in cursor to restore later
        const cursorLastValue =
          lastRow && sortField === "date"
            ? new Date(lastRow.date).toISOString()
            : lastRow
            ? lastRow[sortField]
            : null;
      
        return {
          data: sliced,
          nextCursor: lastRow
            ? this.encodeCursor({
                lastId: String(lastRow._id),
                lastValue: cursorLastValue,
                sortBy,
                sortOrder,
              })
            : null,
          hasMore,
        };
      }

    async getSingleCost(costId: string, user: IUser) {

        const cost = await this.costModel.findOne(costScope(costId, user))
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
        // split the same way balances split it, so the leftover cent shows on the right person
        const userShare = included
            ? +(shareCents(cost.amountCents, (cost.populated('sharedBy') ?? cost.sharedBy) as any[], user._id) / 100).toFixed(2)
            : 0;

        const pastHouse = isPastHouseCost(cost, user);
        const pastHouseName = pastHouse
            ? ((await this.houseModel.findById(cost.house).select({ name: 1 }).lean()) as any)?.name ?? null
            : null;

        return {
            ...cost.toObject(),
            amount: amountDollars, // expose dollars
            userShare,
            pastHouse,
            pastHouseName,
        };
    }

    async addCost(body: AddCostDto, user: IUser) {
        // run again from the start if it clashes with another change to this house's balances
        const created = await inTransaction(this.connection, async (session) => {
            const me = new Types.ObjectId(user._id);
            const created: any[] = [];
            for (const cost of body.costs) {
                // Sent again (the first answer got lost, or "Try again"): you already added this one
                if (cost.clientId) {
                    const seen = await this.costModel.exists({ addedBy: me, clientId: cost.clientId }).session(session);
                    if (seen) continue;
                }

                // Left out = only you
                const paidBy = cost.paidBy ? new Types.ObjectId(cost.paidBy) : me;
                const sharedBy = cost.sharedBy?.length ? cost.sharedBy.map(id => new Types.ObjectId(id)) : [paidBy];
                const personal = isPersonal(paidBy, sharedBy);

                if (!user.house) {
                    // No house: every cost is your own
                    if (!personal || !paidBy.equals(me)) throw new Error(NEED_HOUSE);
                } else {
                    // A cost with only one person on it goes into that person's own spending, so only they
                    // can add it (a housemate can't put a cost into someone else's private costs)
                    if (personal && !paidBy.equals(me)) throw new Error(ONLY_THEIR_OWN);
                    const [res] = await this.houseModel.aggregate([
                        {
                            $match: {
                                _id: new Types.ObjectId(user.house),
                                members: { $all: [me, paidBy, ...sharedBy] },
                            },
                        },
                    ]).session(session);
                    if (!res) throw new Error("Someone on this isn't in the house any more. Refresh and try again.");
                }

                // dollars -> cents
                const amountCents = toCents(cost.amount);

                const newCost = new this.costModel({
                    _id: new Types.ObjectId(),
                    name: cost.name,
                    date: cost.date || new Date(),
                    paidBy,
                    category: cost.category,
                    addedBy: me,
                    updatedBy: me,
                    sharedBy,
                    amountCents: amountCents,
                    house: personal ? null : new Types.ObjectId(user.house),
                    files: cost.files || [],
                    notes: cost.notes || null,
                    ...(cost.clientId ? { clientId: cost.clientId } : {}),
                });
                await newCost.save({ session });
                created.push(newCost);

                // update pairwise balances with cents (a personal cost has nobody to owe)
                if (newCost.house) {
                    await this.balanceService.applyForAdd(
                        {
                            house: newCost.house,
                            paidBy: newCost.paidBy,
                            sharedBy: newCost.sharedBy as any,
                            amountCents: amountCents,
                        },
                        session
                    );
                }

                // analytics
                await this.userCostAnalyticsService.onCostAdd(
                    {
                        userId: newCost.paidBy,       // analytics tied to payer
                        houseId: newCost.house,       // null: the person's own row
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
            if (user.house) await this.balanceService.compactHouseBalances(user.house, session);
            return created;
        });
        if (created.length) this.notify.costsAdded(user, created);
    }

    async editCost(costId: string, body: EditCostDto, user: IUser) {
        const { before, cost } = await inTransaction(this.connection, async (session) => {
            const cost = await this.costModel.findOne(costScope(costId, user)).session(session);
            if (!cost) throw new Error('Invalid request');
            if (!canChangeShared(cost as any, user)) throw new Error(NOT_YOURS_TO_CHANGE);

            const targetPaidBy = body.paidBy
                ? new Types.ObjectId(body.paidBy)
                : (cost.paidBy as Types.ObjectId);

            const sameSet = (a: Types.ObjectId[], b: Types.ObjectId[]) =>
                a.length === b.length && a.map(String).sort().join() === b.map(String).sort().join();

            // The same people in a different order is no change: the order decides who takes a leftover cent,
            // so keeping the stored order means re-saving the same split can never move a cent (on a locked
            // cost that cent would be a debt nobody can settle)
            const sentSharedBy = body.sharedBy?.map(id => new Types.ObjectId(id));
            const targetSharedBy: Types.ObjectId[] =
                sentSharedBy && !sameSet(sentSharedBy, cost.sharedBy as Types.ObjectId[])
                    ? sentSharedBy
                    : (cost.sharedBy as Types.ObjectId[]);
            const moneyChanged =
                (body.amount !== undefined && toCents(body.amount) !== cost.amountCents) ||
                !targetPaidBy.equals(cost.paidBy as Types.ObjectId) ||
                !sameSet(targetSharedBy, cost.sharedBy as Types.ObjectId[]);

            // From a house you've left: its money was settled when you left, so only the details can change
            const pastHouse = isPastHouseCost(cost, user);
            if (pastHouse && moneyChanged) throw new Error(PAST_HOUSE_LOCKED);

            // Only people being newly added must be house members: someone already on this cost stays on it
            // after leaving the house, so an old cost can still be edited without silently dropping them
            const alreadyOn = new Set([cost.paidBy, ...(cost.sharedBy as Types.ObjectId[])].map(id => id.toString()));
            const newcomers = [targetPaidBy, ...targetSharedBy].filter(id => !alreadyOn.has(id.toString()));

            // Someone on this cost has left (they were settled up to leave). Changing who paid, the split or the
            // amount would hand them a new balance nobody can settle, so only the name, category, date and
            // notes can change from now on.
            // (A personal cost has only its owner on it, so nobody on it can have left.)
            const houseDoc = cost.house && !pastHouse
                ? await this.houseModel.findById(user.house).select({ members: 1 }).session(session).lean()
                : null;
            const gone = cost.house && !pastHouse
                ? await formerMembers(
                    this.connection,
                    (houseDoc?.members ?? []) as Types.ObjectId[],
                    [cost.paidBy as Types.ObjectId, ...(cost.sharedBy as Types.ObjectId[])],
                    session,
                )
                : [];
            if (gone.length) {
                if (moneyChanged) {
                    throw new Error(
                        `${joinNames(gone)} ${gone.length === 1 ? 'has' : 'have'} left the house, so this cost's amount and split can't change any more. You can still edit the name, category, date and notes.`,
                    );
                }
            } else if (moneyChanged && cost.house && isExitLocked(cost)) {
                // someone on it left (their share became a loan) and has since come back: still fixed
                throw new Error(
                    "Someone on this cost left the house and what they owed became a loan, so its amount and split can't change any more. You can still edit the name, category, date and notes.",
                );
            }

            // Sharing it with someone else makes it a house cost; down to one person makes it personal
            const nextPersonal = isPersonal(targetPaidBy, targetSharedBy);
            if (pastHouse) {
                // nothing about who's on it changes, so there's no house membership to check
            } else if (!user.house) {
                if (!nextPersonal || !targetPaidBy.equals(new Types.ObjectId(user._id))) throw new Error(NEED_HOUSE);
            } else {
                // Down to one person makes it that person's own cost: only they can do that
                if (nextPersonal && !targetPaidBy.equals(new Types.ObjectId(user._id))) throw new Error(ONLY_THEIR_OWN);
                const [res] = await this.houseModel.aggregate([
                    {
                        $match: {
                            _id: new Types.ObjectId(user.house),
                            members: {
                                $all: [
                                    new Types.ObjectId(user._id),
                                    ...newcomers,
                                ],
                            },
                        },
                    },
                ]).session(session);
                if (!res) throw new Error("Someone on this isn't in the house any more. Refresh and try again.");
            }
            const nextHouse = pastHouse ? cost.house : nextPersonal ? null : new Types.ObjectId(user.house);

            const before = {
                _id: cost._id,
                name: cost.name,
                amountCents: cost.amountCents,
                paidBy: cost.paidBy,
                sharedBy: [...(cost.sharedBy as Types.ObjectId[])],
                date: cost.date,
            };

            const oldSnap = {
                house: cost.house ? new Types.ObjectId(cost.house as any) : null,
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
                // the split worked out above (the stored order when it's the same people)
                updateDto.sharedBy = targetSharedBy;
            }
            if (updateDto.amount != null) {
                updateDto.amountCents = toCents(updateDto.amount);
                delete updateDto.amount;
            }

            Object.assign(cost, updateDto, {
                house: nextHouse,
                updatedBy: new Types.ObjectId(user._id),
                updatedAt: new Date(),
            });
            await cost.save({ session });

            const newSnap = {
                house: cost.house ? new Types.ObjectId(cost.house as any) : null,
                paidBy: new Types.ObjectId(cost.paidBy as any),
                sharedBy: (cost.sharedBy as Types.ObjectId[]).map(x => new Types.ObjectId(x)),
                amountCents: cost.amountCents,
                category: cost.category,
                date: cost.date,
            };

            // balances
            // (a personal side has nobody to owe, so it adds or removes nothing)
            // (a past-house cost's money can't change, so its balances are left alone)
            if (!pastHouse) {
                await this.balanceService.applyForEdit(oldSnap, newSnap, session);
                if (user.house) await this.balanceService.compactHouseBalances(user.house, session);
            }

            // ---------- USER COST ANALYTICS ----------
            await this.userCostAnalyticsService.onCostEdit(
                {
                    houseId: oldSnap.house,
                    old: {
                        houseId: oldSnap.house,
                        userId: oldSnap.paidBy,
                        amountCents: oldSnap.amountCents,
                        date: oldSnap.date,
                        category: oldSnap.category,
                        tags: [],          // plug cost.tags when you add them
                        source: undefined, // plug category when you add it
                    },
                    next: {
                        houseId: newSnap.house,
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
            return { before, cost };
        });
        this.notify.costEdited(user, before, cost as any);
        return cost;
    }

    async deleteCost(costId: string, user: IUser) {
        const deleted = await inTransaction(this.connection, async (session) => {
            // get the doc first so we can reverse its effect
            const existing = await this.costModel.findOne(costScope(costId, user)).session(session);
            if (!existing) throw new Error('Invalid request');
            if (isPastHouseCost(existing, user)) throw new Error("This cost is from a house you've left, so it can't be deleted.");
            if (!canChangeShared(existing as any, user)) throw new Error(NOT_YOURS_TO_CHANGE);

            // deleting would give someone who left a balance nobody can settle (not possible for a personal cost)
            const houseDoc = existing.house
                ? await this.houseModel.findById(user.house).select({ members: 1 }).session(session).lean()
                : null;
            const gone = existing.house
                ? await formerMembers(
                    this.connection,
                    (houseDoc?.members ?? []) as Types.ObjectId[],
                    [existing.paidBy as Types.ObjectId, ...(existing.sharedBy as Types.ObjectId[])],
                    session,
                )
                : [];
            if (gone.length) {
                throw new Error(`${joinNames(gone)} ${gone.length === 1 ? 'has' : 'have'} left the house, so this cost can't be deleted any more.`);
            }
            if (existing.house && isExitLocked(existing)) {
                throw new Error("Someone on this cost left the house and what they owed became a loan, so it can't be deleted any more.");
            }

            const deleted = await this.costModel.findOneAndDelete({ _id: existing._id }).session(session);
            if (!deleted) throw new Error('Invalid request');

            if (deleted.house) {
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
            }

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
            return deleted;
        });
        this.notify.costDeleted(user, deleted as any);
    }

    // get unique user ids
    getUniqueUserIds = (...costGroups: ICost[][]): string[] => {
        const uniqueUserIds = new Set<string>();

        costGroups.flat().forEach(cost => {
            cost.sharedBy.forEach(userId => uniqueUserIds.add(userId.toString()));
        });

        return Array.from(uniqueUserIds);
    };

    encodeCursor(payload: CursorPayload) {
        return Buffer.from(JSON.stringify(payload), "utf8").toString("base64");
    }

    decodeCursor(cursor?: string): CursorPayload | null {
        if (!cursor) return null;

        // reject raw objectId, this endpoint uses composite cursor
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

            if (!["date", "amount", "name"].includes(sortBy)) return null;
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
