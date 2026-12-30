// test/loans/reminder.mjs
//
// TEST ONLY. Checks the pay-back-by reminder (LoanService.sendReminders, which the hourly cron calls from 9am):
// the borrower of an open loan gets one reminder when the date is 2 days away or nearer, and nobody else does.
// When the borrower isn't in the app ("I lent Mum"), the lender gets it instead.
// Makes two fake people and a few loans straight in the ozsave-test database, runs the reminder in a copy of the
// server (no HTTP; build it first with `npx nest build`), checks who got one, then removes it all.
//   NODE_ENV=stg DATABASE_NAME=ozsave-test node test/loans/reminder.mjs
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');

if (process.env.DATABASE_NAME !== 'ozsave-test') throw new Error('Run with DATABASE_NAME=ozsave-test');
const env = {};
for (const line of fs.readFileSync(path.join(ROOT, '.env.stg'), 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i < 1 || line.trim().startsWith('#')) continue;
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
}
const client = new MongoClient(env.DATABASE_HOST);
await client.connect();
const db = client.db('ozsave-test');
if (db.databaseName !== 'ozsave-test') throw new Error('Refusing to run outside ozsave-test');

let passed = 0;
let failed = 0;
const ok = (cond, what, extra = '') => {
    if (cond) passed++;
    else failed++;
    console.log(`${cond ? 'OK  ' : 'FAIL'} ${what}${extra ? `  · ${extra}` : ''}`);
};

// Melbourne day keys, the same as the server's todayKey()
const { DateTime } = require('luxon');
const day = (n) => DateTime.now().setZone('Australia/Melbourne').plus({ days: n }).toFormat('yyyy-LL-dd');

const house = new ObjectId();
const lender = { _id: new ObjectId(), name: 'Rem Lender', email: 'loan.rem.lender@example.com', house };
const borrower = { _id: new ObjectId(), name: 'Rem Borrower', email: 'loan.rem.borrower@example.com', house };
const base = { owner: lender._id, lender: lender._id, borrower: borrower._id, otherName: null, amountCents: 50000, paidCents: 0, forgivenCents: 0, paybacks: [], remindedAt: null, createdAt: new Date(), updatedAt: new Date() };
const loans = {
    tomorrow: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(1), paidCents: 20000 },
    inTwoDays: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(2) },
    inFiveDays: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(5) },
    yesterday: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(-1) },
    noDate: { ...base, _id: new ObjectId(), status: 'active', dueDate: null },
    toMum: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(1), borrower: null, otherName: 'Mum' },
    fromDad: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(2), owner: borrower._id, lender: null, otherName: 'Dad', amountCents: 8000 },
    paidBack: { ...base, _id: new ObjectId(), status: 'repaid', dueDate: day(1), paidCents: 50000 },
    alreadyReminded: { ...base, _id: new ObjectId(), status: 'active', dueDate: day(0), remindedAt: new Date() },
};

async function cleanup() {
    await db.collection('loans').deleteMany({ _id: { $in: Object.values(loans).map((l) => l._id) } });
    await db.collection('users').deleteMany({ _id: { $in: [lender._id, borrower._id] } });
}

// What the notification service logs for each push (it logs every one, phones or not)
const pushes = [];
const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (chunk, ...rest) => {
    const s = String(chunk);
    if (s.includes('[push]')) pushes.push(s);
    return write(chunk, ...rest);
};

let app;
try {
    await db.collection('users').insertMany([lender, borrower]);
    await db.collection('loans').insertMany(Object.values(loans));

    process.env.NODE_ENV = process.env.NODE_ENV || 'stg';
    const { NestFactory } = require('@nestjs/core');
    const { AppModule } = require(path.join(ROOT, 'dist/app.module.js'));
    const { LoanService } = require(path.join(ROOT, 'dist/modules/loan/services/loan.service.js'));
    app = await NestFactory.createApplicationContext(AppModule, { logger: ['log', 'error', 'warn'] });
    const service = app.get(LoanService);

    await service.sendReminders();
    await new Promise((r) => setTimeout(r, 1500)); // the push goes out after the call returns
    const reminded = async (k) => !!(await db.collection('loans').findOne({ _id: loans[k]._id }))?.remindedAt;
    const toBorrower = pushes.filter((p) => p.includes(`user=${borrower._id}`));

    ok(await reminded('tomorrow'), 'due tomorrow: reminded');
    ok(await reminded('inTwoDays'), 'due in 2 days: reminded');
    ok(!(await reminded('inFiveDays')), 'due in 5 days: not yet');
    ok(!(await reminded('yesterday')), 'date already gone by: no reminder');
    ok(!(await reminded('noDate')), 'no pay-back-by date: no reminder');
    ok(await reminded('toMum'), 'lent to Mum (not in the app), due tomorrow: reminded');
    ok(await reminded('fromDad'), 'borrowed from Dad (not in the app), due in 2 days: reminded');
    ok(!(await reminded('paidBack')), 'paid back: no reminder');
    const toLender = pushes.filter((p) => p.includes(`user=${lender._id}`));
    ok(toBorrower.length === 3, 'the borrower got exactly 3 pushes (2 from Rem, 1 from Dad)', String(toBorrower.length));
    ok(toLender.length === 1, "the lender got exactly 1: Mum's loan, since Mum isn't in the app", String(toLender.length));
    ok(toLender.some((p) => p.includes('Mum should pay you back by tomorrow') && p.includes('$500.00 is left')), 'says who should pay the lender back, and when', toLender[0]?.match(/title=.*/)?.[0]?.trim());
    ok(toBorrower.some((p) => p.includes('Pay Dad back by') && p.includes('$80.00 is left')), 'the borrower is told to pay Dad back, by name', toBorrower.find((p) => p.includes('Dad'))?.match(/title=.*/)?.[0]?.trim());
    ok(toBorrower.some((p) => p.includes('Pay Rem back by tomorrow') && p.includes('$300.00 is left')), 'says who, when and what is left', toBorrower[0]?.match(/title=.*/)?.[0]?.trim());

    pushes.length = 0;
    await service.sendReminders();
    await new Promise((r) => setTimeout(r, 1000));
    ok(!pushes.some((p) => p.includes(`user=${borrower._id}`)), 'running again sends nothing more');
} catch (e) {
    failed++;
    console.log('FAIL', e?.stack ?? e);
} finally {
    await cleanup();
    await app?.close();
    await client.close();
    process.stdout.write = write;
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
