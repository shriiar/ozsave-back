// One-off move for "a cost belongs to a house only if it's shared with someone else".
//
// Run with (pick the database explicitly; add --dry-run to only count):
//   NODE_ENV=stg DATABASE_NAME=<db> npx ts-node -r tsconfig-paths/register src/scripts/move-solo-to-person.ts [--dry-run]
//
// What it does, for every cost filed under a house that has only one person on it (they paid and only they
// share it):
//   1. Takes that cost's numbers off the payer's house row in UserAnalytics for its day and adds them to the
//      payer's own row (house: null), which is where personal costs are counted now. Each cost was counted
//      as its own amount, so moving it cost by cost keeps every person's daily totals exactly the same.
//   2. Sets the cost's house to null.
// Both happen in one transaction per cost. A cost like this never created a balance (nobody else owes on it),
// so balances don't change.
//
// Bills follow the same rule: a bill under a house with only its payer on it gets house null (bills have no
// dashboard numbers of their own, so that's all).
//
// Safe to re-run: a moved cost has no house any more, so a second run doesn't find it.
// Uses a standalone mongoose connection so no cron jobs start.

import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import mongoose from 'mongoose';
import * as moment from 'moment-timezone';
import { DEFAULT_TIMEZONE } from '../common/config/timezone.config';

function loadEnv() {
  const currentEnv = process.env.NODE_ENV || 'stg';
  for (const file of [`.env.${currentEnv}`, '.env']) {
    const fullPath = path.resolve(process.cwd(), file);
    // DATABASE_NAME from the command line wins over the file (dotenv never overwrites)
    if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath });
  }
}

async function main() {
  loadEnv();
  const dryRun = process.argv.includes('--dry-run');
  const uri = process.env.DATABASE_HOST;
  const dbName = process.env.DATABASE_NAME;
  if (!uri || !dbName) throw new Error('DATABASE_HOST and DATABASE_NAME must be set');
  console.log(`Database: ${dbName}${dryRun ? ' (dry run)' : ''}`);

  const conn = await mongoose.createConnection(uri, { dbName }).asPromise();
  const db = conn.db!;
  const costs = db.collection('costs');
  const rows = db.collection('useranalytics');
  const bills = db.collection('billings');
  const soloFilter = {
    house: { $ne: null },
    sharedBy: { $size: 1 },
    $expr: { $eq: [{ $arrayElemAt: ['$sharedBy', 0] }, '$paidBy'] },
  };

  try {
    // --- Bills ---
    const soloBills = await bills.countDocuments(soloFilter);
    console.log(`Found ${soloBills} bill(s) under a house with only one person on them`);
    if (!dryRun && soloBills) {
      const rb = await bills.updateMany(soloFilter, { $set: { house: null } });
      console.log(`Moved ${rb.modifiedCount} bill(s) to their payer`);
    }

    // --- Costs ---
    const solo = await costs.find(soloFilter).toArray();
    console.log(`Found ${solo.length} cost(s) under a house with only one person on them`);
    if (dryRun) return;

    let moved = 0;
    let noHouseRow = 0;
    for (const c of solo) {
      const m = moment.tz(c.date, DEFAULT_TIMEZONE).startOf('day');
      const dayKey = m.format('YYYY-MM-DD');
      const cents = Number(c.amountCents) || 0;
      const category = String(c.category ?? '').trim();

      const plus: Record<string, number> = { 'totals.cost.amountCents': cents, 'totals.cost.count': 1 };
      if (category) plus[`costByCategory.${category}`] = cents;
      const minus = Object.fromEntries(Object.entries(plus).map(([k, v]) => [k, -v]));

      const session = conn.getClient().startSession();
      try {
        await session.withTransaction(async () => {
          const r = await rows.updateOne({ user: c.paidBy, house: c.house, dayKey }, { $inc: minus }, { session });
          // No house row means this cost was never counted, so don't count it on the person's row either
          if (r.matchedCount) {
            await rows.updateOne(
              { user: c.paidBy, house: null, dayKey },
              {
                $setOnInsert: { user: c.paidBy, house: null, day: m.toDate(), dayKey, createdAt: new Date() },
                $inc: plus,
                $set: { updatedAt: new Date() },
              },
              { upsert: true, session },
            );
          } else {
            noHouseRow++;
          }
          await costs.updateOne({ _id: c._id }, { $set: { house: null } }, { session });
        });
      } finally {
        await session.endSession();
      }
      moved++;
    }
    console.log(`Moved ${moved} cost(s) to their payer${noHouseRow ? ` (${noHouseRow} had no spending row to move)` : ''}`);
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
