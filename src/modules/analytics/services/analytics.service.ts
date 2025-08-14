import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';
import { Analytics } from '../analytics.model';

type IdLike = Types.ObjectId | string;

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

@Injectable()
export class AnalyticsService {
  constructor(
    @InjectModel(Analytics.name) private readonly analyticsModel: Model<Analytics>,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) {}

  async onAdd(input: AddInput, session?: ClientSession) {
    await this.applyDelta({
      house: input.house,
      paidBy: input.paidBy,
      date: input.date,
      amountDelta: this.assertCents(input.amountCents),
      countDelta: 1,
      session,
    });
  }

  async onDelete(input: DeleteInput, session?: ClientSession) {
    await this.applyDelta({
      house: input.house,
      paidBy: input.paidBy,
      date: input.date,
      amountDelta: -this.assertCents(input.amountCents),
      countDelta: -1,
      session,
    });
  }

  // Call only if (date | amount | paidBy) actually changed
  async onEdit(input: EditInput, session?: ClientSession) {
    const oldAmt = this.assertCents(input.old.amountCents);
    const newAmt = this.assertCents(input.next.amountCents);

    const sameDay = this.sameDayKey(input.old.date, input.next.date);
    const samePayer = this.toId(input.old.paidBy).equals(this.toId(input.next.paidBy));

    if (sameDay && samePayer) {
      const diff = newAmt - oldAmt;
      if (diff === 0) return;
      await this.applyDelta({
        house: input.house,
        paidBy: input.next.paidBy,
        date: input.next.date,
        amountDelta: diff,
        countDelta: 0,
        session,
      });
      return;
    }

    // reverse old
    await this.applyDelta({
      house: input.house,
      paidBy: input.old.paidBy,
      date: input.old.date,
      amountDelta: -oldAmt,
      countDelta: -1,
      session,
    });

    // apply new
    await this.applyDelta({
      house: input.house,
      paidBy: input.next.paidBy,
      date: input.next.date,
      amountDelta: newAmt,
      countDelta: 1,
      session,
    });
  }

  // ===== internals =====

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

  private async applyDelta(args: {
    house: IdLike;
    paidBy: IdLike;
    date: Date | string | number;
    amountDelta: number; // cents
    countDelta: number;  // +/-1 or 0
    session?: ClientSession;
  }) {
    const houseId = this.toId(args.house);
    const payerId = this.toId(args.paidBy);
    const { dayKey, dayUtc } = this.dayParts(args.date);
    const payerKey = payerId.toString();

    await this.analyticsModel.updateOne(
      { house: houseId, dayKey },
      {
        $setOnInsert: { house: houseId, day: dayUtc, dayKey },
        $inc: {
          'totals.amountCents': args.amountDelta,
          'totals.count': args.countDelta,
          [`paidBy.${payerKey}`]: args.amountDelta,
        },
      },
      { upsert: true, session: args.session },
    );

    await this.maybeCleanupZeroDay(houseId, dayKey, args.session);
  }

  // If totals reach zero and all paidBy entries are zero or missing, remove the doc
  private async maybeCleanupZeroDay(houseId: Types.ObjectId, dayKey: string, session?: ClientSession) {
    const doc = await this.analyticsModel
      .findOne({ house: houseId, dayKey })
      .select({ 'totals.amountCents': 1, 'totals.count': 1, paidBy: 1 })
      .lean()
      .session(session ?? null);

    if (!doc) return;

    const totalZero = (doc.totals?.amountCents ?? 0) === 0 && (doc.totals?.count ?? 0) === 0;
    if (!totalZero) return;

    const map = doc.paidBy as Record<string, number> | undefined;
    const allZero = !map || Object.values(map).every(v => (v ?? 0) === 0);
    if (allZero) {
      await this.analyticsModel.deleteOne({ house: houseId, dayKey }).session(session ?? null);
    }
  }
}