// src/modules/analytics/services/user-analytics.service.ts

import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import * as moment from 'moment-timezone';

import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';

type IdLike = Types.ObjectId | string;

interface IncomeAddInput {
  userId: IdLike;
  houseId: IdLike;
  amountCents: number;
  date: Date | string | number;
  tags?: string[];
  source?: string; // IncomeSource enum as string
  incomeType?: string; // IncomeType enum as string
}

interface IncomeEditInput {
  userId: IdLike;
  houseId: IdLike;
  old: {
    amountCents: number;
    date: Date | string | number;
    tags?: string[];
    source?: string;
    incomeType?: string;
  };
  next: {
    amountCents: number;
    date: Date | string | number;
    tags?: string[];
    source?: string;
    incomeType?: string;
  };
}

interface IncomeDeleteInput {
  userId: IdLike;
  houseId: IdLike;
  amountCents: number;
  date: Date | string | number;
  tags?: string[];
  source?: string;
  incomeType?: string;
}

@Injectable()
export class UserIncomeAnalyticsService {

  constructor(
    @InjectModel(UserAnalytics.name) private readonly analyticsModel: Model<UserAnalytics>,
    @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) { }

  // ========== PUBLIC API: INCOME ==========

  async onIncomeAdd(input: IncomeAddInput, session?: ClientSession) {
    await this.applyIncomeDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.date,
      amountDelta: this.assertCents(input.amountCents),
      countDelta: 1,
      tags: input.tags ?? [],
      source: input.source,
      incomeType: input.incomeType,
      session,
    });
  }

  async onIncomeDelete(input: IncomeDeleteInput, session?: ClientSession) {
    await this.applyIncomeDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.date,
      amountDelta: -this.assertCents(input.amountCents),
      countDelta: -1,
      tags: input.tags ?? [],
      source: input.source,
      incomeType: input.incomeType,
      session,
    });
  }

  async onIncomeEdit(input: IncomeEditInput, session?: ClientSession) {
    const oldAmt = this.assertCents(input.old.amountCents);
    const newAmt = this.assertCents(input.next.amountCents);

    const sameDay = this.sameDayKey(input.old.date, input.next.date);

    const oldTags = input.old.tags ?? [];
    const newTags = input.next.tags ?? [];
    const oldSource = input.old.source;
    const newSource = input.next.source;
    const oldIncomeType = input.old.incomeType;
    const newIncomeType = input.next.incomeType;

    const tagsUnchanged =
      oldTags.length === newTags.length &&
      oldTags.every(t => newTags.includes(t));

    const sourceUnchanged = oldSource === newSource;
    const incomeTypeUnchanged = oldIncomeType === newIncomeType;

    // If same calendar day AND tags/source/incomeType unchanged, we can do a simple diff
    if (sameDay && tagsUnchanged && sourceUnchanged && incomeTypeUnchanged) {
      const diff = newAmt - oldAmt;
      if (diff === 0) return;

      await this.applyIncomeDelta({
        userId: input.userId,
        houseId: input.houseId,
        date: input.next.date,
        amountDelta: diff,
        countDelta: 0,
        tags: newTags,
        source: newSource,
        incomeType: newIncomeType,
        session,
      });
      return;
    }

    // Otherwise, reverse old snapshot...
    await this.applyIncomeDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.old.date,
      amountDelta: -oldAmt,
      countDelta: -1,
      tags: oldTags,
      source: oldSource,
      incomeType: oldIncomeType,
      session,
    });

    // ...and apply new snapshot
    await this.applyIncomeDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.next.date,
      amountDelta: newAmt,
      countDelta: 1,
      tags: newTags,
      source: newSource,
      incomeType: newIncomeType,
      session,
    });
  }

  // ========== INTERNAL HELPERS ==========

  private toId(v: IdLike): Types.ObjectId {
    return v instanceof Types.ObjectId ? v : new Types.ObjectId(v);
  }

  private dayParts(dateLike: Date | string | number): { dayKey: string; dayUtc: Date } {
    const m = moment.tz(dateLike, DEFAULT_TIMEZONE).startOf('day');
    return {
      dayKey: m.format('YYYY-MM-DD'),
      dayUtc: m.toDate(),
    };
  }

  private sameDayKey(a: Date | string | number, b: Date | string | number): boolean {
    return this.dayParts(a).dayKey === this.dayParts(b).dayKey;
  }

  private assertCents(n: number): number {
    if (!Number.isFinite(n)) throw new Error('amountCents must be finite');
    if (Math.round(n) !== n) throw new Error('amountCents must be an integer');
    return n;
  }

  private async applyIncomeDelta(args: {
    userId: IdLike;
    houseId: IdLike;
    date: Date | string | number;
    amountDelta: number; // cents
    countDelta: number;  // +/-1 or 0
    tags?: string[];
    source?: string;
    incomeType?: string;
    session?: ClientSession;
  }) {
    const userId = this.toId(args.userId);
    const houseId = this.toId(args.houseId);
    const { dayKey, dayUtc } = this.dayParts(args.date);

    // base increments
    const inc: Record<string, number> = {
      'totals.income.amountCents': args.amountDelta,
      'totals.income.count': args.countDelta,
    };

    // tag breakdown (dedupe tags to avoid double-count)
    if (args.tags && args.tags.length) {
      const uniqueTags = Array.from(
        new Set(
          args.tags
            .map(t => t.trim())
            .filter(t => t.length > 0),
        ),
      );
      for (const tag of uniqueTags) {
        const key = `incomeByTag.${tag}`;
        inc[key] = (inc[key] ?? 0) + args.amountDelta;
      }
    }

    // source breakdown
    if (args.source) {
      const key = `incomeBySource.${args.source}`;
      inc[key] = (inc[key] ?? 0) + args.amountDelta;
    }

    // incomeType x source breakdown
    if (args.incomeType && args.source) {
      const key = `incomeByTypeSource.${args.incomeType}:${args.source}`;
      inc[key] = (inc[key] ?? 0) + args.amountDelta;
    }

    await this.analyticsModel.updateOne(
      { user: userId, house: houseId, dayKey },
      {
        $setOnInsert: {
          user: userId,
          house: houseId,
          day: dayUtc,
          dayKey,
        },
        $inc: inc,
      },
      { upsert: true, session: args.session },
    );

    // optional: add a cleanup method if you want to delete rows where everything is 0
  }
}