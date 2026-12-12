// One-off move for "income belongs to the person, not the house".
//
// Run with (pick the database explicitly):
//   NODE_ENV=stg DATABASE_NAME=<db> npx ts-node -r tsconfig-paths/register src/scripts/move-income-to-person.ts
//
// What it does:
//   1. Removes the old `house` field from every Income doc (nothing reads it any more).
//   2. Moves the income numbers in UserAnalytics daily docs off the house rows and onto the person's
//      own row for that day (house: null), which is where new income is counted now. Spending numbers
//      stay on the house rows.
//
// Safe to re-run: once a house row's income numbers are moved they're gone from it, so a second run
// finds nothing to move. Uses a standalone mongoose connection so no cron jobs start.

import * as dotenv from 'dotenv';
import * as fs from 'fs';
import * as path from 'path';
import mongoose from 'mongoose';

function loadEnv() {
  const currentEnv = process.env.NODE_ENV || 'stg';
  for (const file of [`.env.${currentEnv}`, '.env']) {
    const fullPath = path.resolve(process.cwd(), file);
    // DATABASE_NAME from the command line wins over the file (dotenv never overwrites)
    if (fs.existsSync(fullPath)) dotenv.config({ path: fullPath });
  }
}

const INCOME_MAPS = ['incomeBySource', 'incomeByTag', 'incomeByTypeSource'] as const;

async function main() {
  loadEnv();
  const uri = process.env.DATABASE_HOST;
  const dbName = process.env.DATABASE_NAME;
  if (!uri || !dbName) throw new Error('DATABASE_HOST and DATABASE_NAME must be set');
  console.log(`Database: ${dbName}`);

  const conn = await mongoose.createConnection(uri, { dbName }).asPromise();
  const db = conn.db!;

  try {
    // --- Step 1: incomes lose their house ---
    const r1 = await db.collection('incomes').updateMany({ house: { $exists: true } }, { $unset: { house: '' } });
    console.log(`Step 1: removed house from ${r1.modifiedCount} income(s)`);

    // --- Step 2: income numbers move from house rows to the person's own row ---
    const rows = db.collection('useranalytics');
    const cursor = rows.find({
      house: { $ne: null },
      $or: [
        { 'totals.income': { $exists: true } },
        ...INCOME_MAPS.map((k) => ({ [k]: { $exists: true } })),
      ],
    });

    let moved = 0;
    for await (const d of cursor) {
      const inc: Record<string, number> = {};
      const amt = Number(d?.totals?.income?.amountCents) || 0;
      const cnt = Number(d?.totals?.income?.count) || 0;
      if (amt) inc['totals.income.amountCents'] = amt;
      if (cnt) inc['totals.income.count'] = cnt;
      for (const map of INCOME_MAPS) {
        for (const [k, v] of Object.entries(d?.[map] ?? {})) {
          if (Number(v)) inc[`${map}.${k}`] = Number(v);
        }
      }

      if (Object.keys(inc).length) {
        await rows.updateOne(
          { user: d.user, house: null, dayKey: d.dayKey },
          { $setOnInsert: { user: d.user, house: null, day: d.day, dayKey: d.dayKey, createdAt: new Date() }, $inc: inc, $set: { updatedAt: new Date() } },
          { upsert: true },
        );
      }
      await rows.updateOne(
        { _id: d._id },
        { $unset: { 'totals.income': '', incomeBySource: '', incomeByTag: '', incomeByTypeSource: '' } },
      );
      moved++;
    }
    console.log(`Step 2: moved income numbers off ${moved} house day row(s)`);
  } finally {
    await conn.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
