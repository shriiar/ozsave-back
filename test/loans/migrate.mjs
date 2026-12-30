// test/loans/migrate.mjs
//
// TEST ONLY. Checks how loans from before are moved over when the server starts (LoanService.onModuleInit):
//   - the lender added every old loan, so they become its owner
//   - waiting to be confirmed: now a loan (active); turned down: removed
//   - a payment waiting to be accepted counts now, unless it's more than what's left; a rejected one goes
//   - a loan those payments pay off in full is paid back
// Puts a few old-style loans straight in the ozsave-test database, starts a copy of the server (no HTTP;
// build it first with `npx nest build`), checks them, then removes them.
//   NODE_ENV=stg DATABASE_NAME=ozsave-test node test/loans/migrate.mjs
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

const house = new ObjectId();
const lender = new ObjectId();
const borrower = new ObjectId();
const t = (d) => new Date(Date.now() - d * 86_400_000);
const pb = (amountCents, status, by, daysAgo) => ({ _id: new ObjectId(), amountCents, status, addedBy: by, date: t(daysAgo), note: null, respondedAt: null });
const base = { house, lender, borrower, paidCents: 0, forgivenCents: 0, paybacks: [], note: null, dueDate: null, remindedAt: null, closedAt: null, createdAt: t(10), updatedAt: t(10) };
const loans = {
    waiting: { ...base, _id: new ObjectId(), status: 'waiting', amountCents: 10000 },
    declined: { ...base, _id: new ObjectId(), status: 'declined', amountCents: 20000 },
    mixed: {
        ...base, _id: new ObjectId(), status: 'active', amountCents: 100000, paidCents: 30000,
        paybacks: [pb(30000, 'accepted', lender, 5), pb(20000, 'waiting', borrower, 2), pb(10000, 'rejected', borrower, 3)],
    },
    tooMuch: { ...base, _id: new ObjectId(), status: 'active', amountCents: 50000, paidCents: 30000, paybacks: [pb(30000, 'accepted', lender, 5), pb(30000, 'waiting', borrower, 1)] },
    paysOff: { ...base, _id: new ObjectId(), status: 'active', amountCents: 50000, paidCents: 30000, paybacks: [pb(30000, 'accepted', lender, 5), pb(20000, 'waiting', borrower, 1)] },
    forgiven: { ...base, _id: new ObjectId(), status: 'forgiven', amountCents: 40000, paidCents: 10000, forgivenCents: 30000, paybacks: [pb(10000, 'accepted', lender, 6)], closedAt: t(4) },
};
const get = (k) => db.collection('loans').findOne({ _id: loans[k]._id });

let app;
try {
    await db.collection('loans').insertMany(Object.values(loans));

    process.env.NODE_ENV = process.env.NODE_ENV || 'stg';
    const { NestFactory } = require('@nestjs/core');
    const { AppModule } = require(path.join(ROOT, 'dist/app.module.js'));
    app = await NestFactory.createApplicationContext(AppModule, { logger: ['error', 'warn'] });
    // onModuleInit has run by now (createApplicationContext waits for it)

    const w = await get('waiting');
    ok(w?.status === 'active' && String(w?.owner) === String(lender), 'waiting to be confirmed: now active, the lender owns it', `${w?.status} owner=${w?.owner}`);
    ok(!(await get('declined')), 'turned down: removed');
    const m = await get('mixed');
    ok(m?.paidCents === 50000 && m?.paybacks?.length === 2 && m.paybacks.every((p) => p.status === 'accepted') && m.status === 'active', 'the waiting $200 counts, the rejected $100 is gone: $500 paid', `${m?.paidCents} · ${m?.paybacks?.map((p) => `${p.amountCents}:${p.status}`).join(',')}`);
    const tm = await get('tooMuch');
    ok(tm?.paidCents === 30000 && tm?.paybacks?.length === 1 && tm.status === 'active', 'a waiting payment more than what was left is dropped', `${tm?.paidCents} · ${tm?.paybacks?.length}`);
    const po = await get('paysOff');
    ok(po?.paidCents === 50000 && po?.status === 'repaid' && !!po?.closedAt, 'a waiting payment that pays it off: paid back', `${po?.paidCents} ${po?.status}`);
    const f = await get('forgiven');
    ok(f?.status === 'forgiven' && f?.forgivenCents === 30000 && f?.paidCents === 10000 && String(f?.owner) === String(lender), 'a forgiven loan stays as it was (with an owner)', `${f?.status} ${f?.forgivenCents}`);
    const idx = (await db.collection('loans').indexes()).map((i) => i.name);
    ok(!idx.includes('loan_lender_clientId') && idx.includes('loan_owner_clientId'), "the old one-per-lender tag index is gone; there's one per owner", idx.join(','));

    // a second start changes nothing more
    const snap = JSON.stringify(await db.collection('loans').find({ _id: { $in: Object.values(loans).map((l) => l._id) } }).sort({ _id: 1 }).toArray());
    await app.get(require(path.join(ROOT, 'dist/modules/loan/services/loan.service.js')).LoanService).onModuleInit();
    const snap2 = JSON.stringify(await db.collection('loans').find({ _id: { $in: Object.values(loans).map((l) => l._id) } }).sort({ _id: 1 }).toArray());
    ok(snap === snap2, 'running it again changes nothing');
} catch (e) {
    failed++;
    console.log('FAIL', e?.stack ?? e);
} finally {
    await db.collection('loans').deleteMany({ _id: { $in: Object.values(loans).map((l) => l._id) } });
    await app?.close();
    await client.close();
    console.log(`\n${passed} passed, ${failed} failed`);
    process.exit(failed ? 1 : 0);
}
