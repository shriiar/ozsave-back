// test/settlement/run.mjs
// Settling up: the payer's request (now with the day it was paid), and the person owed recording money they
// got ("Ben paid me $40"), which counts straight away. Not while the payer's own request waits for them.
//   TEST_LOGIN=true NODE_ENV=stg PORT=3005 DATABASE_NAME=ozsave-test node dist/main.js   (server under test)
//   TEST_API=http://localhost:3005/api node test/settlement/run.mjs
// Its own fake house (settle.a…e@example.com), rebuilt at the start and removed at the end. ozsave-test only.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { makeTestLogin } from '../_login.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');
const API = process.env.TEST_API ?? 'http://localhost:3005/api';
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(API)) throw new Error('Only ever run this against a local test server');
function readEnv(file) {
    const out = {};
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const i = line.indexOf('=');
        if (i < 1 || line.trim().startsWith('#')) continue;
        out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    }
    return out;
}
const env = readEnv(path.join(ROOT, '.env.stg'));
const client = new MongoClient(env.DATABASE_HOST);
await client.connect();
const db = client.db('ozsave-test');
if (db.databaseName !== 'ozsave-test') throw new Error('Refusing to run outside ozsave-test');
const testLogin = makeTestLogin(env, db.collection('users'));
const NAMES = ['A', 'B', 'C', 'D', 'E'];
const IN_HOUSE = ['A', 'B', 'C', 'D'];
const EMAIL = (n) => `settle.${n.toLowerCase()}@example.com`;
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
const daysAgo = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/* ------------------------------ setup ------------------------------ */
async function removeAll() {
    const users = await db.collection('users').find({ $or: [{ email: { $in: NAMES.map(EMAIL) } }, { name: { $in: NAMES.map((n) => `${n} Settle`) }, deletedAt: { $ne: null } }] }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ name: 'Settle Test House' }).toArray();
    const hids = houses.map((h) => h._id);
    for (const c of ['costs', 'settlements', 'balances', 'billings']) await db.collection(c).deleteMany({ house: { $in: hids } });
    await db.collection('loans').deleteMany({ $or: [{ owner: { $in: ids } }, { lender: { $in: ids } }, { borrower: { $in: ids } }] });
    await db.collection('goals').deleteMany({ user: { $in: ids } });
    await db.collection('notifications').deleteMany({ user: { $in: ids } }).catch(() => {});
    await db.collection('houses').deleteMany({ _id: { $in: hids } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
}
if (process.argv[2] === 'remove') { await removeAll(); await client.close(); console.log('removed'); process.exit(0); }

await removeAll();
const template = await db.collection('users').findOne({ email: 'ava.tester@example.com' });
if (!template) throw new Error('Run test/seed-test-accounts.mjs first (needs ava.tester@example.com)');
const houseId = new ObjectId();
const P = {};
for (const n of NAMES) {
    const { _id, email, name, house, houseInvitations, pushTokens, role, ...rest } = template;
    const r = await db.collection('users').insertOne({
        ...rest, name: `${n} Settle`, email: EMAIL(n), house: n === 'E' ? null : houseId, role: n === 'A' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
await db.collection('houses').insertOne({
    _id: houseId, name: 'Settle Test House', admin: P.A._id, members: IN_HOUSE.map((n) => P[n]._id),
    memberInvitations: [], code: 'SET' + Math.random().toString(36).slice(2, 8).toUpperCase(), createdAt: new Date(), updatedAt: new Date(),
});
const id = (n) => String(P[n]._id);

async function call(who, method, p, body) {
    const r = await fetch(API + p, { method, headers: { Authorization: 'Bearer ' + P[who].token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, ok: r.ok, data: j.data, message: Array.isArray(j.message) ? j.message.join('; ') : j.message };
}

let pass = 0, fail = 0;
const failures = [];
const check = (what, ok, detail = '') => {
    ok ? pass++ : (fail++, failures.push(what));
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? '  · ' + String(detail).slice(0, 200) : ''}`);
};
const refused = (r) => !r.ok && r.status >= 400 && r.status < 500;


const owes = async (from, to) => (await db.collection('balances').findOne({ house: houseId, from: P[from]._id, to: P[to]._id }))?.amountCents ?? 0;
const day = (n) => new Date(Date.now() - n * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });

// B paid $100 split with A: A owes B $50. C paid $60 split with A: A owes C $30.
check('setup: costs', (await call('B', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Groceries', amount: 100, category: 'groceries', date: TODAY, paidBy: id('B'), sharedBy: [id('A'), id('B')] }] })).ok
    && (await call('C', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Power', amount: 60, category: 'groceries', date: TODAY, paidBy: id('C'), sharedBy: [id('A'), id('C')] }] })).ok);
check('setup: A owes B $50 and C $30', (await owes('A', 'B')) === 5000 && (await owes('A', 'C')) === 3000, `${await owes('A', 'B')} ${await owes('A', 'C')}`);

/* ---------------- the person owed records it ---------------- */
let r = await call('B', 'POST', '/settlement/received', { from: id('A'), amount: 20, notes: 'Cash', date: day(2) });
check('B records $20 A paid them: counts straight away', r.ok && (await owes('A', 'B')) === 3000, r.message);
const rec = await db.collection('settlements').findOne({ house: houseId, toUser: P.B._id, addedBy: P.B._id });
check('…saved as confirmed, with the note and the day', rec?.status === 'accepted' && !rec?.open && rec?.note === 'Cash' && Math.abs(new Date(rec?.date) - Date.parse(`${day(2)}T12:00:00Z`)) < 1000, JSON.stringify(rec)?.slice(0, 200));
check('more than A owes B is refused', refused(await call('B', 'POST', '/settlement/received', { from: id('A'), amount: 31 })) && (await owes('A', 'B')) === 3000);
check('a day in the future is refused', refused(await call('B', 'POST', '/settlement/received', { from: id('A'), amount: 1, date: day(-2) })));
check('a day over a year back is refused', refused(await call('B', 'POST', '/settlement/received', { from: id('A'), amount: 1, date: day(400) })));
check('recording from someone who owes you nothing is refused', refused(await call('A', 'POST', '/settlement/received', { from: id('B'), amount: 1 })));
check("recording from someone outside the house is refused", refused(await call('B', 'POST', '/settlement/received', { from: id('E'), amount: 1 })));
check('recording from yourself is refused', refused(await call('B', 'POST', '/settlement/received', { from: id('B'), amount: 1 })));
check('D (not owed by A) cannot record a payment from A to B', refused(await call('D', 'POST', '/settlement/received', { from: id('A'), amount: 1 })) && (await owes('A', 'B')) === 3000);

/* ---------------- the payer's request still works, with a date ---------------- */
r = await call('A', 'POST', '/settlement/add', { payTo: id('C'), amount: 10, date: day(1) });
check('A says they paid C $10 yesterday: waits for C, balance unchanged', r.ok && (await owes('A', 'C')) === 3000, r.message);
const req = (await call('C', 'GET', '/settlement/requests')).data?.incoming?.[0];
check('C sees it, with the day', req?.amount === 10 && !!req?.date && Math.abs(new Date(req.date) - Date.parse(`${day(1)}T12:00:00Z`)) < 1000, JSON.stringify(req)?.slice(0, 200));
const blocked = await call('C', 'POST', '/settlement/received', { from: id('A'), amount: 5 });
check("while A's request waits, C can't record another payment from A", refused(blocked) && /Accept it or turn it down first/.test(blocked.message ?? ''), blocked.message);
check('C accepts it', (await call('C', 'PUT', `/settlement/${req?._id}/accept`)).ok && (await owes('A', 'C')) === 2000);
r = await call('C', 'POST', '/settlement/received', { from: id('A'), amount: 20 });
check('then C records the rest: A owes C nothing', r.ok && (await owes('A', 'C')) === 0, r.message);
const edit = await call('A', 'POST', '/settlement/add', { payTo: id('B'), amount: 5 });
const ed = await call('A', 'PUT', `/settlement/edit/${edit.data?._id}`, { amount: 6, date: day(3) });
check('A changes their request, with a new day', ed.ok && ed.data?.amountCents === 600, ed.message);
check('a request dated in the future is refused', refused(await call('A', 'PUT', `/settlement/edit/${edit.data?._id}`, { date: day(-1) })));
// A owes B $30 (B's own records) with A's $6 request still waiting: B answers it first
const bReq = (await call('B', 'GET', '/settlement/requests')).data?.incoming?.[0];
check('B turns down the $6', (await call('B', 'PUT', `/settlement/${bReq?._id}/reject`)).ok);
const many = await Promise.all(Array.from({ length: 5 }, () => call('B', 'POST', '/settlement/received', { from: id('A'), amount: 10 })));
check('5 × "A paid me $10" at once on $30: 3 count, never more than owed', many.filter((x) => x.ok).length === 3 && (await owes('A', 'B')) === 0 && many.every((x) => x.status < 500), `${many.filter((x) => x.ok).length} ok · ${many.map((x) => x.status).join(',')}`);

/* ------------------------------ done ------------------------------ */
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('Failed:\n  ' + failures.join('\n  ')); process.exit(1); }
