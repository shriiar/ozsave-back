// One-off backfill for the `incomeType` (tfn | abn | cash) feature.
//
// Run with:
//   npx ts-node -r tsconfig-paths/register src/scripts/backfill-income-type.ts
//
// What it does:
//   1. Sets incomeType='tfn' on every Income doc that doesn't have the field yet.
//   2. Recomputes the `incomeByTypeSource` composite map on existing UserAnalytics
//      daily docs by re-aggregating raw Income docs, grouped by (user, house, dayKey,
//      incomeType, source). This step uses `$set` (full overwrite), not `$inc`, so the
//      whole script is safe to re-run.
//
// Uses a standalone mongoose connection (not NestFactory.createApplicationContext)
// to avoid booting ScheduleModule's cron jobs as a side effect.

import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import mongoose from 'mongoose';
import * as moment from 'moment-timezone';

import { IncomeSchema } from '../modules/income/income.model';
import { UserAnalyticsSchema } from '../modules/user-analytics/user-analytics.model';
import { DEFAULT_TIMEZONE } from '../common/config/timezone.config';

const DEFAULT_INCOME_TYPE = 'tfn';
const DEFAULT_SOURCE = 'manual';
const BATCH_SIZE = 500;

function loadEnv() {
  const currentEnv = process.env.NODE_ENV || 'stg';
  for (const file of [`.env.${currentEnv}`, '.env']) {
    const fullPath = path.resolve(process.cwd(), file);
    if (fs.existsSync(fullPath)) {
      dotenv.config({ path: fullPath });
    }
  }
}

// MUST match dayParts() in user-income-analytics.service.ts exactly
function dayKeyFor(date: Date): string {
  return moment.tz(date, DEFAULT_TIMEZONE).startOf('day').format('YYYY-MM-DD');
}

async function main() {
  loadEnv();

  const uri = process.env.DATABASE_HOST;
  const dbName = process.env.DATABASE_NAME;

  if (!uri) {
    throw new Error('DATABASE_HOST is not set (check your .env / .env.stg file)');
  }

  const conn = await mongoose.createConnection(uri, { dbName }).asPromise();

  const IncomeModel = conn.model('Income', IncomeSchema);
  const UserAnalyticsModel = conn.model('UserAnalytics', UserAnalyticsSchema);

  try {
    // --- Step 1: backfill raw Income docs missing incomeType ---
    const incomeResult = await IncomeModel.updateMany(
      { incomeType: { $exists: false } },
      { $set: { incomeType: DEFAULT_INCOME_TYPE } },
    );
    console.log(`Step 1: set incomeType=${DEFAULT_INCOME_TYPE} on ${incomeResult.modifiedCount} Income doc(s)`);

    // --- Step 2: recompute incomeByTypeSource by re-aggregating raw Income docs ---
    const cursor = IncomeModel.find(
      {},
      { addedBy: 1, house: 1, amountCents: 1, incomeType: 1, source: 1, date: 1 },
    )
      .lean()
      .cursor();

    // key: `${userId}|${houseId}|${dayKey}` -> { "type:source": cents }
    const buckets = new Map<string, Record<string, number>>();

    for await (const doc of cursor as any) {
      const dayKey = dayKeyFor(doc.date);
      const bucketKey = `${doc.addedBy}|${doc.house}|${dayKey}`;
      const compositeKey = `${doc.incomeType ?? DEFAULT_INCOME_TYPE}:${doc.source ?? DEFAULT_SOURCE}`;

      const entry = buckets.get(bucketKey) ?? {};
      entry[compositeKey] = (entry[compositeKey] ?? 0) + (doc.amountCents ?? 0);
      buckets.set(bucketKey, entry);
    }

    console.log(`Step 2: recomputed ${buckets.size} (user, house, day) bucket(s) from raw Income`);

    // --- Step 3: write recomputed incomeByTypeSource onto matching UserAnalytics docs ---
    const ops: any[] = [];
    let unmatchedCandidates = 0;

    for (const [bucketKey, typeSourceMap] of buckets.entries()) {
      const [userId, houseId, dayKey] = bucketKey.split('|');
      ops.push({
        updateOne: {
          // UserAnalyticsSchema declares user/house via `@Prop({ type: Types.ObjectId, ... })`,
          // which the @nestjs/mongoose decorator pipeline resolves to a Mixed schema path (not
          // a real ObjectId SchemaType) — Mixed paths do NOT auto-cast strings to ObjectId in
          // query filters, so passing the string form here would silently match zero documents.
          filter: {
            user: new mongoose.Types.ObjectId(userId),
            house: new mongoose.Types.ObjectId(houseId),
            dayKey,
          },
          update: { $set: { incomeByTypeSource: typeSourceMap } },
          upsert: false,
        },
      });
    }

    for (let i = 0; i < ops.length; i += BATCH_SIZE) {
      const batch = ops.slice(i, i + BATCH_SIZE);
      const res = await UserAnalyticsModel.bulkWrite(batch, { ordered: false });
      unmatchedCandidates += batch.length - res.matchedCount;
      console.log(
        `  bulkWrite batch ${i}-${i + batch.length}: matched=${res.matchedCount} modified=${res.modifiedCount}`,
      );
    }

    if (unmatchedCandidates > 0) {
      console.warn(
        `Warning: ${unmatchedCandidates} bucket(s) had no matching UserAnalytics doc — these Income docs may predate the analytics aggregation and were skipped (no doc was created).`,
      );
    }

    console.log('Backfill complete.');
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error('Backfill failed:', err);
  process.exit(1);
});
