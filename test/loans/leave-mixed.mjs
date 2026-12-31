// test/loans/leave-mixed.mjs
// Leaving a house, the mixed cases: owing two people, being owed by two, several shared loans with different
// housemates, a loan between two others (untouched), a loan with someone outside the app (untouched), the leaver
// starting a new house, and a second person leaving afterwards.
//   TEST_LOGIN=true NODE_ENV=stg PORT=3005 DATABASE_NAME=ozsave-test node dist/main.js   (server under test)
//   TEST_API=http://localhost:3005/api node test/loans/leave-mixed.mjs
// Its own fake house (mix.a…e@example.com), rebuilt at the start and removed at the end. ozsave-test only.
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
const EMAIL = (n) => `mix.${n.toLowerCase()}@example.com`;
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
const daysAgo = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/* ------------------------------ setup ------------------------------ */
async function removeAll() {
    const users = await db.collection('users').find({ $or: [{ email: { $in: NAMES.map(EMAIL) } }, { name: { $in: NAMES.map((n) => `${n} Mix`) }, deletedAt: { $ne: null } }] }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ name: { $in: ['Mix Test House', 'B New Mix House'] } }).toArray();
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
        ...rest, name: `${n} Mix`, email: EMAIL(n), house: n === 'E' ? null : houseId, role: n === 'A' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
await db.collection('houses').insertOne({
    _id: houseId, name: 'Mix Test House', admin: P.A._id, members: IN_HOUSE.map((n) => P[n]._id),
    memberInvitations: [], code: 'MIX' + Math.random().toString(36).slice(2, 8).toUpperCase(), createdAt: new Date(), updatedAt: new Date(),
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



const loansOf = async (who) => { const l = (await call(who, 'GET', '/loans')).data; return [...(l?.lent ?? []), ...(l?.borrowed ?? [])]; };
const byNote = (list, note) => list.find((l) => l.note === note);
const sortJ = (a) => JSON.stringify([...(a ?? [])].sort());
const balRows = async () => (await db.collection('balances').find({ house: houseId }).toArray()).map((b) => `${NAMES.find((n) => P[n]._id.equals(b.from))}>${NAMES.find((n) => P[n]._id.equals(b.to))}:${b.amountCents}`).sort().join(' ');
const cost = (who, amount, sharedBy) => call(who, 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Mix', amount, category: 'groceries', date: TODAY, paidBy: id(who), sharedBy: sharedBy.map(id) }] });
const lend = (who, to, amount, notes) => call(who, 'POST', '/loans/add', { direction: 'lent', person: id(to), amount, notes });

/* ------------------------------ setup ------------------------------ */
check('setup: B owes A $150 and C $150', (await cost('A', 300, ['A', 'B'])).ok && (await cost('C', 300, ['C', 'B'])).ok && (await balRows()) === 'B>A:15000 B>C:15000', await balRows());
const LAB = (await lend('A', 'B', 50, 'A lent B')).data?._id;
const LBC = (await lend('B', 'C', 30, 'B lent C')).data?._id;
const pay10 = await call('C', 'POST', `/loans/${LBC}/payments`, { amount: 10, notes: 'C paid some' });
const LBD = (await lend('B', 'D', 15, 'B lent D')).data?._id;
const LAC = (await lend('A', 'C', 25, 'A lent C')).data?._id;
const LOUT = (await call('B', 'POST', '/loans/add', { direction: 'lent', name: 'Dave', amount: 20, notes: 'B lent Dave' })).data?._id;
check('setup: 5 loans (3 of them B\'s with housemates, one A–C, one with Dave)', !!(LAB && LBC && LBD && LAC && LOUT && pay10.ok));

/* ---------------- B leaves, owing two people ---------------- */
const bCheck = (await call('B', 'GET', '/user/leave-check')).data;
check("B's leave check: both debts become loans, and the loans with A, C and D split",
    bCheck?.canLeave === true && sortJ(bCheck?.toLoans) === sortJ(['You owe A $150.00', 'You owe C $150.00']) && sortJ(bCheck?.loansSplit) === sortJ(['A', 'C', 'D']),
    JSON.stringify({ t: bCheck?.toLoans, s: bCheck?.loansSplit }));
check('B leaves', (await call('B', 'PUT', '/user/leave-house')).ok);
check("who owes whom: nothing left with B, nothing else made up", (await balRows()) === '', await balRows());

const bL = await loansOf('B');
const owesA = bL.find((l) => l.leftover && l.other?.name === 'A Mix');
const owesC = bL.find((l) => l.leftover && l.other?.name === 'C Mix');
check('B has "You owe A $150" and "You owe C $150", left over from the house', owesA?.role === 'borrower' && owesA?.amountCents === 15000 && owesC?.role === 'borrower' && owesC?.amountCents === 15000 && owesA?.fromHouse === 'Mix Test House');
const aLeft = (await loansOf('A')).find((l) => l.leftover);
const cLeft = (await loansOf('C')).find((l) => l.leftover);
check('A and C each have their own "B owes you $150"', aLeft?.role === 'lender' && aLeft?.amountCents === 15000 && aLeft?.other?.name === 'B Mix' && cLeft?.role === 'lender' && cLeft?.amountCents === 15000);

const aAB = (await loansOf('A')).find((l) => l._id === LAB);
const bAB = byNote(bL, 'A lent B');
check('A lent B $50: A keeps it (B by name), B has a copy', aAB?.outside === true && aAB?.mine === true && aAB?.other?.name === 'B Mix' && bAB?._id !== LAB && bAB?.role === 'borrower' && bAB?.mine === true && bAB?.amountCents === 5000);
const cBC = (await loansOf('C')).find((l) => l._id === LBC);
const bBC = byNote(bL, 'B lent C');
check("B lent C $30: C keeps it, B gets a copy, both with C's $10 payment", cBC?.mine === true && cBC?.leftCents === 2000 && bBC?._id !== LBC && bBC?.leftCents === 2000 && bBC?.paybacks?.length === 1);
const dBD = (await loansOf('D')).find((l) => l._id === LBD);
check('B lent D $15: D keeps it, B gets a copy', dBD?.mine === true && dBD?.outside === true && !!byNote(bL, 'B lent D') && byNote(bL, 'B lent D')._id !== LBD);
const aAC = (await loansOf('A')).find((l) => l._id === LAC);
check('A lent C $25 (not B\'s): still shared between A and C', aAC?.outside === false && aAC?.other?.name === 'C Mix' && (await loansOf('C')).some((l) => l._id === LAC));
const bOut = bL.find((l) => l._id === LOUT);
check('B lent Dave $20: the same loan, unchanged', bOut?.amountCents === 2000 && bOut?.mine === true && !bOut?.fromHouse);
check('B now has 6 loans: 2 left over, 3 copies, Dave', bL.length === 6, bL.length);

const bPay = await call('B', 'POST', `/loans/${bBC?._id}/payments`, { amount: 5 });
check("B adds $5 on B's copy: C's stays at $20 left", bPay.ok && bPay.data?.leftCents === 1500 && (await loansOf('C')).find((l) => l._id === LBC)?.leftCents === 2000, bPay.message);
const cPay = await call('C', 'POST', `/loans/${cLeft?._id}/payments`, { amount: 50 });
check("C records $50 of the $150 B owed: B's copy still says $150", cPay.ok && (await loansOf('B')).find((l) => l._id === owesC?._id)?.leftCents === 15000, cPay.message);
check("C can't touch B's copy", refused(await call('C', 'POST', `/loans/${bBC?._id}/payments`, { amount: 1 })));

/* ---------------- B starts a new house ---------------- */
const before = JSON.stringify((await loansOf('B')).map((l) => [l._id, l.leftCents]).sort());
const made = await call('B', 'POST', '/house/create', { name: 'B New Mix House' });
const newHouse = await db.collection('houses').findOne({ name: 'B New Mix House' });
check('B creates a new house', made.ok && !!newHouse, made.message);
check("B's loans are the same in the new house", JSON.stringify((await loansOf('B')).map((l) => [l._id, l.leftCents]).sort()) === before);
check('the new house owes nothing from the old one', (await db.collection('balances').countDocuments({ house: newHouse?._id })) === 0);

/* ---------------- D leaves, owed by two people ---------------- */
check('setup: A and C each owe D $30', (await cost('D', 90, ['A', 'C', 'D'])).ok && (await balRows()) === 'A>D:3000 C>D:3000', await balRows());
const dCheck = (await call('D', 'GET', '/user/leave-check')).data;
check("D's leave check: two debts to D become loans; D's loan from B is already D's own, so nothing splits",
    sortJ(dCheck?.toLoans) === sortJ(['A owes you $30.00', 'C owes you $30.00']) && (dCheck?.loansSplit ?? []).length === 0, JSON.stringify({ t: dCheck?.toLoans, s: dCheck?.loansSplit }));
const bBefore = (await loansOf('B')).length;
check('D leaves', (await call('D', 'PUT', '/user/leave-house')).ok);
const dL = await loansOf('D');
check('D has "A owes you $30" and "C owes you $30"', dL.filter((l) => l.leftover && l.role === 'lender' && l.amountCents === 3000).length === 2);
check('A and C each have "You owe D $30"', (await loansOf('A')).some((l) => l.leftover && l.role === 'borrower' && l.other?.name === 'D Mix' && l.amountCents === 3000) && (await loansOf('C')).some((l) => l.leftover && l.role === 'borrower' && l.other?.name === 'D Mix'));
check("D's loan from B: unchanged, and B's loans untouched", dL.some((l) => l._id === LBD) && (await loansOf('B')).length === bBefore);

/* ---------------- C leaves too (the second-to-last) ---------------- */
const cCheck = (await call('C', 'GET', '/user/leave-check')).data;
check("C's leave check: C owes D nothing now (that's a loan), the loan with A splits", (cCheck?.toLoans ?? []).length === 0 && sortJ(cCheck?.loansSplit) === sortJ(['A']), JSON.stringify({ t: cCheck?.toLoans, s: cCheck?.loansSplit }));
check('C leaves', (await call('C', 'PUT', '/user/leave-house')).ok);
const aAC2 = (await loansOf('A')).find((l) => l._id === LAC);
const cAC = byNote(await loansOf('C'), 'A lent C');
check('A lent C $25: A keeps it, C gets a copy', aAC2?.outside === true && aAC2?.other?.name === 'C Mix' && cAC?._id !== LAC && cAC?.role === 'borrower');
check('A is alone, and nothing is owed in the house', (await balRows()) === '');
check("every loan is private now: none shared between two people", (await db.collection('loans').countDocuments({ owner: { $in: Object.values(P).map((p) => p._id) }, lender: { $ne: null }, borrower: { $ne: null } })) === 0);

/* ------------------------------ done ------------------------------ */
await db.collection('houses').deleteMany({ name: 'B New Mix House' });
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('Failed:\n  ' + failures.join('\n  ')); process.exit(1); }
