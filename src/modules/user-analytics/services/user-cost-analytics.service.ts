// src/modules/analytics/services/user-cost-analytics.service.ts

import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import * as moment from 'moment-timezone';

import { UserAnalytics } from '../user-analytics.model';
import { Balance } from 'src/modules/balance/balance.model';
import { DEFAULT_TIMEZONE } from 'src/common/config/timezone.config';

type IdLike = Types.ObjectId | string;

// ----- INPUT TYPES -----

interface CostAddInput {
  userId: IdLike;       // paidBy user
  houseId: IdLike | null; // null: a personal cost
  amountCents: number;
  category: string;
  date: Date | string | number;
  tags?: string[];      // optional, if you later add cost tags
  source?: string;      // optional, e.g. "grocery", "rent"
}

interface CostEditInput {
  houseId: IdLike | null;
  old: {
    houseId?: IdLike | null; // when set, overrides houseId (a cost can move between a house and personal)
    userId: IdLike;
    amountCents: number;
    date: Date | string | number;
    category: string;
    tags?: string[];
    source?: string;
  };
  next: {
    houseId?: IdLike | null;
    userId: IdLike;
    amountCents: number;
    date: Date | string | number;
    category: string;
    tags?: string[];
    source?: string;
  };
}

interface CostDeleteInput {
  userId: IdLike;
  houseId: IdLike | null;
  amountCents: number;
  date: Date | string | number;
  category: string;
  tags?: string[];
  source?: string;
}

@Injectable()
export class UserCostAnalyticsService {
  constructor(
    @InjectModel(UserAnalytics.name)
    private readonly analyticsModel: Model<UserAnalytics>,
    @InjectModel(Balance.name)
    private readonly balanceModel: Model<Balance>, // not used yet, but fine
    @InjectConnection()
    private readonly connection: mongoose.Connection,
  ) { }

  // ========== PUBLIC API: COST ==========

  async onCostAdd(input: CostAddInput, session?: ClientSession, upsert?: boolean) {
    await this.applyCostDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.date,
      amountDelta: this.assertCents(input.amountCents),
      countDelta: 1,
      category: input.category,
      tags: input.tags ?? [],
      source: input.source,
      session,
      upsert,
    });
  }

  async onCostDelete(input: CostDeleteInput, session?: ClientSession, upsert?: boolean) {
    await this.applyCostDelta({
      userId: input.userId,
      houseId: input.houseId,
      date: input.date,
      amountDelta: -this.assertCents(input.amountCents),
      countDelta: -1,
      category: input.category,
      tags: input.tags ?? [],
      source: input.source,
      session,
    });
  }

  async onCostEdit(input: CostEditInput, session?: ClientSession, upsert?: boolean) {
    const oldAmt = this.assertCents(input.old.amountCents);
    const newAmt = this.assertCents(input.next.amountCents);

    const sameDay = this.sameDayKey(input.old.date, input.next.date);
    const sameUser = this.toId(input.old.userId).equals(this.toId(input.next.userId));
    const oldHouse = input.old.houseId !== undefined ? input.old.houseId : input.houseId;
    const nextHouse = input.next.houseId !== undefined ? input.next.houseId : input.houseId;
    const sameHouse = String(oldHouse ?? null) === String(nextHouse ?? null);

    const oldCategory = input.old.category;
    const newCategory = input.next.category;
    const oldTags = input.old.tags ?? [];
    const newTags = input.next.tags ?? [];
    const oldSource = input.old.source;
    const newSource = input.next.source;

    const categoryUnchanged = oldCategory === newCategory;

    const tagsUnchanged =
      oldTags.length === newTags.length &&
      oldTags.every(t => newTags.includes(t));

    const sourceUnchanged = oldSource === newSource;

    // If same user + same day + same tags + same source -> just diff on that doc
    if (sameUser && sameHouse && sameDay && tagsUnchanged && sourceUnchanged && categoryUnchanged) {
      const diff = newAmt - oldAmt;
      if (diff === 0) return;

      await this.applyCostDelta({
        userId: input.next.userId,
        houseId: nextHouse,
        date: input.next.date,
        amountDelta: diff,
        countDelta: 0,
        category: newCategory,
        tags: newTags,
        source: newSource,
        session,
        upsert,
      });
      return;
    }

    // Otherwise:
    // 1) reverse old cost from oldUser+oldDay
    await this.applyCostDelta({
      userId: input.old.userId,
      houseId: oldHouse,
      date: input.old.date,
      amountDelta: -oldAmt,
      countDelta: -1,
      category: oldCategory,
      tags: oldTags,
      source: oldSource,
      session,
    });

    // 2) add new cost for newUser+newDay
    await this.applyCostDelta({
      userId: input.next.userId,
      houseId: nextHouse,
      date: input.next.date,
      amountDelta: newAmt,
      countDelta: 1,
      category: newCategory,
      tags: newTags,
      source: newSource,
      session,
    });
  }

  // ========== INTERNAL HELPERS ==========

  private toId(v: IdLike): Types.ObjectId {
    return v instanceof Types.ObjectId ? v : new Types.ObjectId(v);
  }

  private dayParts(
    dateLike: Date | string | number,
  ): { dayKey: string; dayUtc: Date } {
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

  private async applyCostDelta(args: {
    userId: IdLike;
    houseId: IdLike | null; // null: the person's own row
    date: Date | string | number;
    amountDelta: number; // cents
    countDelta: number;  // +/-1 or 0
    category?: string;
    tags?: string[];
    source?: string;
    session?: ClientSession;
    upsert?: boolean;
  }) {
    const userId = this.toId(args.userId);
    const houseId = args.houseId ? this.toId(args.houseId) : null;
    const { dayKey, dayUtc } = this.dayParts(args.date);

    const inc: Record<string, number> = {
      'totals.cost.amountCents': args.amountDelta,
      'totals.cost.count': args.countDelta,
    };

    // Optional: tags for cost
    if (args.tags && args.tags.length) {
      const uniqueTags = Array.from(
        new Set(
          args.tags
            .map(t => t.trim())
            .filter(t => t.length > 0),
        ),
      );
      for (const tag of uniqueTags) {
        const key = `costByTag.${tag}`;
        inc[key] = (inc[key] ?? 0) + args.amountDelta;
      }
    }

    if (args.category) {
      const category = args.category.trim();
      if (category) {
        const key = `costByCategory.${category}`;
        inc[key] = (inc[key] ?? 0) + args.amountDelta;
      }
    }

    // Optional: source/category for cost
    if (args.source) {
      const key = `costBySource.${args.source}`;
      inc[key] = (inc[key] ?? 0) + args.amountDelta;
    }

    const shouldUpsert = args.upsert ?? (args.amountDelta > 0 || args.countDelta > 0);

    await this.analyticsModel.updateOne(
      { user: userId, house: houseId, dayKey },
      {
        ...(shouldUpsert
          ? {
            $setOnInsert: {
              user: userId,
              house: houseId,
              day: dayUtc,
              dayKey,
            },
          }
          : {}),
        $inc: inc,
      },
      { upsert: shouldUpsert, session: args.session },
    );
  }
}