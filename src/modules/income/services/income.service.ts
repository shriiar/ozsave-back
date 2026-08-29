import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model, Types } from 'mongoose';
import { CommonService } from 'src/common/services/common.service';
import { House } from 'src/modules/house/house.model';
import { AddIncomeDto, EditIncomeDto } from '../income.validation';
import { IUser } from 'src/modules/users/user/users.interface';
import { Income, IncomeType } from '../income.model';
import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { toCents } from 'src/utils';
import { UserAnalyticsService } from 'src/modules/user-analytics/services/user-analytics.service';
import { UserIncomeAnalyticsService } from 'src/modules/user-analytics/services/user-income-analytics.service';

type CursorPayload = {
  lastId: string;
  lastValue: string | number; // date stored as ISO string
  sortBy: "date" | "amount" | "name";
  sortOrder: 1 | -1;
};

@Injectable()
export class IncomeService {

  constructor(
    @InjectModel(Income.name) private readonly incomeModel: Model<Income>,
    @InjectConnection() private readonly connection: mongoose.Connection,
    // private readonly balanceService: BalanceService,
    private readonly userIncomeAnalyticsService: UserIncomeAnalyticsService,
    private readonly commonService: CommonService,
  ) { }

  async getIncomes(page: number, limit: number, filter: any, user: IUser) {
    page = page || 1;
    limit = limit || 10;
    const skip = (page - 1) * limit;

    let { name, source, incomeType, from, to, sortBy, sortOrder } = filter;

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
    if (incomeType) searchCond.push({ incomeType });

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
          incomeType: 1,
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

  async getIncomesCursor(
    limit: number,
    filter: any,
    user: IUser,
    cursor?: string
  ) {
    limit = Number(limit) || 10;
  
    let { name, source, incomeType, from, to, sortBy = "date", sortOrder = -1 } = filter;
  
    sortOrder = Number(sortOrder) === 1 ? 1 : -1;
  
    const sortFieldMap = {
      date: "date",
      amount: "amountCents",
      name: "name",
    } as const;
  
    const sortField = sortFieldMap[sortBy as keyof typeof sortFieldMap] ?? "date";
  
    // Date parsing
    if (from) from = moment.tz(from, "YYYY-MM-DD", DEFAULT_TIMEZONE).startOf("day").toDate();
    if (to) to = moment.tz(to, "YYYY-MM-DD", DEFAULT_TIMEZONE).endOf("day").toDate();
  
    const today = moment.tz(DEFAULT_TIMEZONE);
    if (!from && to) from = today.startOf("day").toDate();
    if (from && !to) to = today.endOf("day").toDate();
  
    const searchCond: any[] = [];
  
    // enforce house + owner (same rule as getIncomes)
    searchCond.push({ house: new Types.ObjectId(user.house) });
    searchCond.push({ addedBy: new Types.ObjectId(user._id) });
  
    if (from) searchCond.push({ date: { $gte: from } });
    if (to) searchCond.push({ date: { $lte: to } });
  
    if (source && source !== "all") searchCond.push({ source });
    if (incomeType && incomeType !== "all") searchCond.push({ incomeType });
  
    if (name && String(name).trim()) {
      searchCond.push({ name: { $regex: String(name).trim(), $options: "i" } });
    }
  
    // ✅ cursor (same rules as cost)
    const decoded = this.decodeCursor(cursor);
  
    // ✅ If cursor sort doesn't match current sort, ignore it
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
        lastValue = Number.isFinite(d.getTime()) ? d : null;
      }
  
      if (sortField === "amountCents") {
        const n = Number(decoded.lastValue);
        lastValue = Number.isFinite(n) ? n : null;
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
      { $match: { $and: searchCond } },
      {
        $project: {
          _id: 1,
          name: 1,
          date: 1,
          status: 1,
          source: 1,
          incomeType: 1,
          tags: 1,
          amountCents: 1,
          amount: { $round: [{ $divide: ["$amountCents", 100] }, 2] },
        },
      },
      { $sort: { [sortField]: sortOrder, _id: sortOrder } },
      { $limit: limit + 1 },
    ];
  
    const agg = this.incomeModel.aggregate(pipeline);
    if (sortField === "name") {
      agg.collation({ locale: "en", strength: 2 });
    }
  
    const data = await agg;
  
    const hasMore = data.length > limit;
    const sliced = hasMore ? data.slice(0, limit) : data;
    const lastRow = sliced.length ? sliced[sliced.length - 1] : null;
  
    // ✅ store date as ISO in cursor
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
          tags: 1,
          source: 1,
          incomeType: 1,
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
        incomeType: body.incomeType ?? IncomeType.tfn,
        tags: body.tags ?? [],
        files: [],
        notes: body.notes ?? null,

        addedBy: new Types.ObjectId(user._id),
        updatedBy: new Types.ObjectId(user._id),
        house: new Types.ObjectId(user.house),
      });

      await income.save({ session });

      // user analytics: income added
      await this.userIncomeAnalyticsService.onIncomeAdd(
        {
          userId: income.addedBy,
          houseId: income.house,
          amountCents: income.amountCents,
          date: income.date,
          tags: income.tags,
          source: income.source,
          incomeType: income.incomeType,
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

      // Mongoose fills in the schema default at hydration time even when the raw
      // stored doc predates a field entirely (both `incomeType` and `source` have
      // schema defaults) — that default is indistinguishable from a real,
      // explicitly-saved value unless we check $isDefault(). Treat a defaulted
      // value as "never actually classified" so we don't wrongly skip/reverse an
      // incomeByTypeSource / incomeBySource bucket that was never populated for
      // this income (see onIncomeEdit's fast-path guard).
      const oldIncomeTypeWasDefaulted = income.$isDefault('incomeType');
      const oldSourceWasDefaulted = income.$isDefault('source');
      if (oldIncomeTypeWasDefaulted) {
        // materialize it now so it's actually persisted on save, closing the
        // gap for any future edit of this same income
        income.markModified('incomeType');
      }
      if (oldSourceWasDefaulted) {
        income.markModified('source');
      }

      // snapshot BEFORE changes for user analytics
      const oldSnap = {
        amountCents: income.amountCents,
        date: income.date,
        tags: income.tags ?? [],
        source: oldSourceWasDefaulted ? undefined : income.source,
        incomeType: oldIncomeTypeWasDefaulted ? undefined : income.incomeType,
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
        amountCents: income.amountCents,
        date: income.date,
        tags: income.tags ?? [],
        source: income.source,
        incomeType: income.incomeType,
      };

      // user analytics: reflect edit (reverse old, apply new inside service)
      await this.userIncomeAnalyticsService.onIncomeEdit(
        {
          userId: income.addedBy,
          houseId: income.house,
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

      // see editIncome() for why $isDefault matters here: a legacy income whose
      // incomeType/source were never actually persisted must not be treated as
      // real values — otherwise deleting it would wrongly decrement a bucket
      // that was never incremented for it in the first place.
      const incomeTypeWasDefaulted = income.$isDefault('incomeType');
      const sourceWasDefaulted = income.$isDefault('source');

      // snapshot BEFORE delete for analytics
      const snap = {
        userId: new Types.ObjectId(income.addedBy as any),
        houseId: new Types.ObjectId(income.house as any),
        amountCents: income.amountCents,
        date: income.date,
        tags: income.tags ?? [],
        source: sourceWasDefaulted ? undefined : income.source,
        incomeType: incomeTypeWasDefaulted ? undefined : income.incomeType,
      };

      // actually delete the income
      await income.deleteOne({ session });

      // user analytics: reverse this income
      await this.userIncomeAnalyticsService.onIncomeDelete(
        {
          userId: snap.userId,
          houseId: snap.houseId,
          amountCents: snap.amountCents,
          date: snap.date,
          tags: snap.tags,
          source: snap.source,
          incomeType: snap.incomeType,
        },
        session,
      );

      await session.commitTransaction();

      return { deleted: true, id: incomeId };
    } catch (error) {
      await session.abortTransaction();
      throw error;
    } finally {
      session.endSession();
    }
  }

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
