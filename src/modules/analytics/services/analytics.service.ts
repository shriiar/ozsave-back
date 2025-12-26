// import { Injectable } from '@nestjs/common';
// import { InjectConnection, InjectModel } from '@nestjs/mongoose';
// import mongoose, { ClientSession, Model, Types } from 'mongoose';
// import * as moment from 'moment-timezone';
// import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
// import { Analytics } from '../analytics.model';
// import { IUser } from 'src/modules/users/user/users.interface';

// type IdLike = Types.ObjectId | string;

// interface AddInput {
//   house: IdLike;
//   paidBy: IdLike;
//   amountCents: number; // integer cents
//   date: Date | string | number;
// }

// interface EditInput {
//   house: IdLike;
//   old: { paidBy: IdLike; amountCents: number; date: Date | string | number };
//   next: { paidBy: IdLike; amountCents: number; date: Date | string | number };
// }

// interface DeleteInput {
//   house: IdLike;
//   paidBy: IdLike;
//   amountCents: number; // integer cents
//   date: Date | string | number;
// }

// type SevenDayPoint = { dayKey: string; amount: number }; // dollars
// type SevenDayResponse = {
//   house: string;
//   from: string; // YYYY-MM-DD
//   to: string;   // YYYY-MM-DD
//   days: SevenDayPoint[];
//   total: number; // dollars
// };

// @Injectable()
// export class AnalyticsService {

//   constructor(
//     @InjectModel(Analytics.name) private readonly analyticsModel: Model<Analytics>,
//     @InjectConnection() private readonly connection: mongoose.Connection,
//   ) { }

//   async onAdd(input: AddInput, session?: ClientSession) {
//     await this.applyDelta({
//       house: input.house,
//       paidBy: input.paidBy,
//       date: input.date,
//       amountDelta: this.assertCents(input.amountCents),
//       countDelta: 1,
//       session,
//     });
//   }

//   async onDelete(input: DeleteInput, session?: ClientSession) {
//     await this.applyDelta({
//       house: input.house,
//       paidBy: input.paidBy,
//       date: input.date,
//       amountDelta: -this.assertCents(input.amountCents),
//       countDelta: -1,
//       session,
//     });
//   }

//   // Call only if (date | amount | paidBy) actually changed
//   async onEdit(input: EditInput, session?: ClientSession) {
//     const oldAmt = this.assertCents(input.old.amountCents);
//     const newAmt = this.assertCents(input.next.amountCents);

//     const sameDay = this.sameDayKey(input.old.date, input.next.date);
//     const samePayer = this.toId(input.old.paidBy).equals(this.toId(input.next.paidBy));

//     if (sameDay && samePayer) {
//       const diff = newAmt - oldAmt;
//       if (diff === 0) return;
//       await this.applyDelta({
//         house: input.house,
//         paidBy: input.next.paidBy,
//         date: input.next.date,
//         amountDelta: diff,
//         countDelta: 0,
//         session,
//       });
//       return;
//     }

//     // reverse old
//     await this.applyDelta({
//       house: input.house,
//       paidBy: input.old.paidBy,
//       date: input.old.date,
//       amountDelta: -oldAmt,
//       countDelta: -1,
//       session,
//     });

//     // apply new
//     await this.applyDelta({
//       house: input.house,
//       paidBy: input.next.paidBy,
//       date: input.next.date,
//       amountDelta: newAmt,
//       countDelta: 1,
//       session,
//     });
//   }

//   private toId(v: IdLike): Types.ObjectId {
//     return v instanceof Types.ObjectId ? v : new Types.ObjectId(v);
//   }

//   private dayParts(dateLike: Date | string | number): { dayKey: string; dayUtc: Date } {
//     const m = moment.tz(dateLike, DEFAULT_TIMEZONE).startOf('day');
//     return { dayKey: m.format('YYYY-MM-DD'), dayUtc: m.toDate() };
//   }

//   private sameDayKey(a: Date | string | number, b: Date | string | number): boolean {
//     return this.dayParts(a).dayKey === this.dayParts(b).dayKey;
//   }

//   private assertCents(n: number): number {
//     if (!Number.isFinite(n)) throw new Error('amountCents must be finite');
//     if (Math.round(n) !== n) throw new Error('amountCents must be an integer');
//     return n;
//   }

//   private async applyDelta(args: {
//     house: IdLike;
//     paidBy: IdLike;
//     date: Date | string | number;
//     amountDelta: number; // cents
//     countDelta: number;  // +/-1 or 0
//     session?: ClientSession;
//   }) {
//     const houseId = this.toId(args.house);
//     const payerId = this.toId(args.paidBy);
//     const { dayKey, dayUtc } = this.dayParts(args.date);
//     const payerKey = payerId.toString();

//     await this.analyticsModel.updateOne(
//       { house: houseId, dayKey },
//       {
//         $setOnInsert: { house: houseId, day: dayUtc, dayKey },
//         $inc: {
//           'totals.amountCents': args.amountDelta,
//           'totals.count': args.countDelta,
//           [`paidBy.${payerKey}`]: args.amountDelta,
//         },
//       },
//       { upsert: true, session: args.session },
//     );

//     await this.maybeCleanupZeroDay(houseId, dayKey, args.session);
//   }

//   // If totals reach zero and all paidBy entries are zero or missing, remove the doc
//   private async maybeCleanupZeroDay(houseId: Types.ObjectId, dayKey: string, session?: ClientSession) {
//     const doc = await this.analyticsModel
//       .findOne({ house: houseId, dayKey })
//       .select({ 'totals.amountCents': 1, 'totals.count': 1, paidBy: 1 })
//       .lean()
//       .session(session ?? null);

//     if (!doc) return;

//     const totalZero = (doc.totals?.amountCents ?? 0) === 0 && (doc.totals?.count ?? 0) === 0;
//     if (!totalZero) return;

//     const map = doc.paidBy as Record<string, number> | undefined;
//     const allZero = !map || Object.values(map).every(v => (v ?? 0) === 0);
//     if (allZero) {
//       await this.analyticsModel.deleteOne({ house: houseId, dayKey }).session(session ?? null);
//     }
//   }

//   private dayKeyOf(d: Date | string): string {
//     return moment.tz(d, DEFAULT_TIMEZONE).startOf('day').format('YYYY-MM-DD');
//   }

//   private buildSevenKeys(start: moment.Moment): string[] {
//     const keys: string[] = [];
//     for (let i = 0; i < 7; i++) keys.push(start.clone().add(i, 'day').format('YYYY-MM-DD'));
//     return keys;
//   }

//   async get7DaysAnalytics(from: Date, to: Date, user: IUser): Promise<SevenDayResponse> {
//     // Normalize to your app timezone (bucket at local midnight)
//     const start = moment.tz(from, DEFAULT_TIMEZONE).startOf('day');
//     const end = moment.tz(to, DEFAULT_TIMEZONE).startOf('day');

//     // Enforce exactly 7 calendar days inclusive: end must equal start + 6 days
//     if (!end.isSame(start.clone().add(6, 'days'), 'day')) {
//       throw new Error('Range must be exactly 7 calendar days (inclusive).');
//     }

//     const dayKeys = this.buildSevenKeys(start);
//     const houseId = new Types.ObjectId(user.house);
//     const payerKey = new Types.ObjectId(user._id).toString();

//     // Fetch only the 7 buckets for this house
//     const docs = await this.analyticsModel
//       .find({ house: houseId, dayKey: { $in: dayKeys } })
//       .select({ dayKey: 1, paidBy: 1 })
//       .lean();

//     // Build a map dayKey -> cents paid by this user
//     const centsByDay = new Map<string, number>();
//     for (const d of docs) {
//       // paidBy is a Map<string, number> (cents) on the schema; when lean() it may be a plain object.
//       const asObj: Record<string, number> =
//         d.paidBy instanceof Map ? Object.fromEntries(d.paidBy as any) : (d.paidBy || {});
//       const cents = asObj[payerKey] ?? 0;
//       centsByDay.set(d.dayKey, cents);
//     }

//     // Fill missing days with 0 and convert to dollars (2dp)
//     const days: SevenDayPoint[] = dayKeys.map(k => ({
//       dayKey: k,
//       amount: Number(((centsByDay.get(k) ?? 0) / 100).toFixed(2)),
//     }));

//     const total = Number(
//       (days.reduce((sum, p) => sum + p.amount, 0)).toFixed(2)
//     );

//     return {
//       house: houseId.toString(),
//       from: dayKeys[0],
//       to: dayKeys[6],
//       days,
//       total,
//     };
//   }
// }

import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Analytics } from '../analytics.model';
import { IUser } from 'src/modules/users/user/users.interface';

type IdLike = Types.ObjectId | string;

// ---------- COST INPUTS ----------

interface AddInput {
  house: IdLike;
  paidBy: IdLike;
  amountCents: number; // integer cents
  date: Date | string | number;
}

interface EditInput {
  house: IdLike;
  old: { paidBy: IdLike; amountCents: number; date: Date | string | number };
  next: { paidBy: IdLike; amountCents: number; date: Date | string | number };
}

interface DeleteInput {
  house: IdLike;
  paidBy: IdLike;
  amountCents: number; // integer cents
  date: Date | string | number;
}

// ---------- INCOME INPUTS ----------

interface IncomeAddInput {
  house: IdLike;
  userId: IdLike;        // who received
  amountCents: number;
  date: Date | string | number;
}

interface IncomeEditInput {
  house: IdLike;
  old: { userId: IdLike; amountCents: number; date: Date | string | number };
  next: { userId: IdLike; amountCents: number; date: Date | string | number };
}

interface IncomeDeleteInput {
  house: IdLike;
  userId: IdLike;
  amountCents: number;
  date: Date | string | number;
}

// ---------- 7-DAY RESPONSE TYPES (COST) ----------

type SevenDayPoint = { dayKey: string; amount: number }; // dollars
type SevenDayResponse = {
  house: string;
  from: string; // YYYY-MM-DD
  to: string;   // YYYY-MM-DD
  days: SevenDayPoint[];
  total: number; // dollars
};

@Injectable()
export class AnalyticsService {

  constructor(
    @InjectModel(Analytics.name) private readonly analyticsModel: Model<Analytics>,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) { }

  // ================= COST: ADD / EDIT / DELETE =================

  async onCostAdd(input: AddInput, session?: ClientSession) {
    await this.applyCostDelta({
      house: input.house,
      userId: input.paidBy,
      date: input.date,
      amountDelta: this.assertCents(input.amountCents),
      countDelta: 1,
      session,
    });
  }

  async onCostDelete(input: DeleteInput, session?: ClientSession) {
    await this.applyCostDelta({
      house: input.house,
      userId: input.paidBy,
      date: input.date,
      amountDelta: -this.assertCents(input.amountCents),
      countDelta: -1,
      session,
    });
  }

  // Call only if (date | amount | paidBy) actually changed
  async onCostEdit(input: EditInput, session?: ClientSession) {
    const oldAmt = this.assertCents(input.old.amountCents);
    const newAmt = this.assertCents(input.next.amountCents);

    const sameDay = this.sameDayKey(input.old.date, input.next.date);
    const samePayer = this.toId(input.old.paidBy).equals(this.toId(input.next.paidBy));

    if (sameDay && samePayer) {
      const diff = newAmt - oldAmt;
      if (diff === 0) return;

      await this.applyCostDelta({
        house: input.house,
        userId: input.next.paidBy,
        date: input.next.date,
        amountDelta: diff,
        countDelta: 0,
        session,
      });
      return;
    }

    // reverse old
    await this.applyCostDelta({
      house: input.house,
      userId: input.old.paidBy,
      date: input.old.date,
      amountDelta: -oldAmt,
      countDelta: -1,
      session,
    });

    // apply new
    await this.applyCostDelta({
      house: input.house,
      userId: input.next.paidBy,
      date: input.next.date,
      amountDelta: newAmt,
      countDelta: 1,
      session,
    });
  }

  // ================= INCOME: ADD / EDIT / DELETE =================

  async onIncomeAdd(input: IncomeAddInput, session?: ClientSession) {
    await this.applyIncomeDelta({
      house: input.house,
      userId: input.userId,
      date: input.date,
      amountDelta: this.assertCents(input.amountCents),
      countDelta: 1,
      session,
    });
  }

  async onIncomeDelete(input: IncomeDeleteInput, session?: ClientSession) {
    await this.applyIncomeDelta({
      house: input.house,
      userId: input.userId,
      date: input.date,
      amountDelta: -this.assertCents(input.amountCents),
      countDelta: -1,
      session,
    });
  }

  async onIncomeEdit(input: IncomeEditInput, session?: ClientSession) {
    const oldAmt = this.assertCents(input.old.amountCents);
    const newAmt = this.assertCents(input.next.amountCents);

    const sameDay = this.sameDayKey(input.old.date, input.next.date);
    const sameUser = this.toId(input.old.userId).equals(this.toId(input.next.userId));

    if (sameDay && sameUser) {
      const diff = newAmt - oldAmt;
      if (diff === 0) return;

      await this.applyIncomeDelta({
        house: input.house,
        userId: input.next.userId,
        date: input.next.date,
        amountDelta: diff,
        countDelta: 0,
        session,
      });
      return;
    }

    // reverse old
    await this.applyIncomeDelta({
      house: input.house,
      userId: input.old.userId,
      date: input.old.date,
      amountDelta: -oldAmt,
      countDelta: -1,
      session,
    });

    // apply new
    await this.applyIncomeDelta({
      house: input.house,
      userId: input.next.userId,
      date: input.next.date,
      amountDelta: newAmt,
      countDelta: 1,
      session,
    });
  }

  // ================= SHARED HELPERS =================

  private toId(v: IdLike): Types.ObjectId {
    return v instanceof Types.ObjectId ? v : new Types.ObjectId(v);
  }

  private dayParts(dateLike: Date | string | number): { dayKey: string; dayUtc: Date } {
    const m = moment.tz(dateLike, DEFAULT_TIMEZONE).startOf('day');
    return { dayKey: m.format('YYYY-MM-DD'), dayUtc: m.toDate() };
  }

  private sameDayKey(a: Date | string | number, b: Date | string | number): boolean {
    return this.dayParts(a).dayKey === this.dayParts(b).dayKey;
  }

  private assertCents(n: number): number {
    if (!Number.isFinite(n)) throw new Error('amountCents must be finite');
    if (Math.round(n) !== n) throw new Error('amountCents must be an integer');
    return n;
  }

  // ---------- write for COST (totals.cost + costPaidBy) ----------

  private async applyCostDelta(args: {
    house: IdLike;
    userId: IdLike;          // paidBy
    date: Date | string | number;
    amountDelta: number;     // cents
    countDelta: number;      // +/-1 or 0
    session?: ClientSession;
  }) {
    const houseId = this.toId(args.house);
    const userId = this.toId(args.userId);
    const { dayKey, dayUtc } = this.dayParts(args.date);
    const key = userId.toString();

    await this.analyticsModel.updateOne(
      { house: houseId, dayKey },
      {
        $setOnInsert: {
          house: houseId,
          day: dayUtc,
          dayKey,
          'totals.cost.amountCents': 0,
          'totals.cost.count': 0,
          'totals.income.amountCents': 0,
          'totals.income.count': 0,
        },
        $inc: {
          'totals.cost.amountCents': args.amountDelta,
          'totals.cost.count': args.countDelta,
          [`costPaidBy.${key}`]: args.amountDelta,
        },
      },
      { upsert: true, session: args.session },
    );

    await this.maybeCleanupZeroDay(houseId, dayKey, args.session);
  }

  // ---------- write for INCOME (totals.income + incomeByUser) ----------

  private async applyIncomeDelta(args: {
    house: IdLike;
    userId: IdLike;          // receivedBy
    date: Date | string | number;
    amountDelta: number;     // cents
    countDelta: number;      // +/-1 or 0
    session?: ClientSession;
  }) {
    const houseId = this.toId(args.house);
    const userId = this.toId(args.userId);
    const { dayKey, dayUtc } = this.dayParts(args.date);
    const key = userId.toString();

    await this.analyticsModel.updateOne(
      { house: houseId, dayKey },
      {
        $setOnInsert: {
          house: houseId,
          day: dayUtc,
          dayKey,
          'totals.cost.amountCents': 0,
          'totals.cost.count': 0,
          'totals.income.amountCents': 0,
          'totals.income.count': 0,
        },
        $inc: {
          'totals.income.amountCents': args.amountDelta,
          'totals.income.count': args.countDelta,
          [`incomeByUser.${key}`]: args.amountDelta,
        },
      },
      { upsert: true, session: args.session },
    );

    await this.maybeCleanupZeroDay(houseId, dayKey, args.session);
  }

  // Remove doc only if BOTH cost and income buckets are effectively empty
  private async maybeCleanupZeroDay(
    houseId: Types.ObjectId,
    dayKey: string,
    session?: ClientSession,
  ) {
    const doc = await this.analyticsModel
      .findOne({ house: houseId, dayKey })
      .select({
        'totals.cost.amountCents': 1,
        'totals.cost.count': 1,
        'totals.income.amountCents': 1,
        'totals.income.count': 1,
        costPaidBy: 1,
        incomeByUser: 1,
      })
      .lean()
      .session(session ?? null);

    if (!doc) return;

    const costZero =
      (doc.totals?.cost?.amountCents ?? 0) === 0 &&
      (doc.totals?.cost?.count ?? 0) === 0;

    const incomeZero =
      (doc.totals?.income?.amountCents ?? 0) === 0 &&
      (doc.totals?.income?.count ?? 0) === 0;

    if (!costZero || !incomeZero) return;

    const costMap = doc.costPaidBy as Record<string, number> | undefined;
    const incomeMap = doc.incomeByUser as Record<string, number> | undefined;

    const costAllZero = !costMap || Object.values(costMap).every(v => (v ?? 0) === 0);
    const incomeAllZero = !incomeMap || Object.values(incomeMap).every(v => (v ?? 0) === 0);

    if (costAllZero && incomeAllZero) {
      await this.analyticsModel
        .deleteOne({ house: houseId, dayKey })
        .session(session ?? null);
    }
  }

  private dayKeyOf(d: Date | string): string {
    return moment.tz(d, DEFAULT_TIMEZONE).startOf('day').format('YYYY-MM-DD');
  }

  private buildSevenKeys(start: moment.Moment): string[] {
    const keys: string[] = [];
    for (let i = 0; i < 7; i++) keys.push(start.clone().add(i, 'day').format('YYYY-MM-DD'));
    return keys;
  }

  // ================= 7-DAY COST ANALYTICS FOR ONE USER =================

  async get7DaysAnalytics(from: Date, to: Date, user: IUser): Promise<SevenDayResponse> {
    const start = moment.tz(from, DEFAULT_TIMEZONE).startOf('day');
    const end = moment.tz(to, DEFAULT_TIMEZONE).startOf('day');

    if (!end.isSame(start.clone().add(6, 'days'), 'day')) {
      throw new Error('Range must be exactly 7 calendar days (inclusive).');
    }

    const dayKeys = this.buildSevenKeys(start);
    const houseId = new Types.ObjectId(user.house);
    const userKey = new Types.ObjectId(user._id).toString();

    const docs = await this.analyticsModel
      .find({ house: houseId, dayKey: { $in: dayKeys } })
      .select({ dayKey: 1, costPaidBy: 1 })
      .lean();

    const centsByDay = new Map<string, number>();
    for (const d of docs) {
      const asObj: Record<string, number> =
        d.costPaidBy instanceof Map ? Object.fromEntries(d.costPaidBy as any) : (d.costPaidBy || {});
      const cents = asObj[userKey] ?? 0;
      centsByDay.set(d.dayKey, cents);
    }

    const days: SevenDayPoint[] = dayKeys.map(k => ({
      dayKey: k,
      amount: Number(((centsByDay.get(k) ?? 0) / 100).toFixed(2)),
    }));

    const total = Number(
      days.reduce((sum, p) => sum + p.amount, 0).toFixed(2),
    );

    return {
      house: houseId.toString(),
      from: dayKeys[0],
      to: dayKeys[6],
      days,
      total,
    };
  }

  // If later you want income-specific 7-day stats for a user,
  // you can clone get7DaysAnalytics and read from incomeByUser instead of costPaidBy.
}