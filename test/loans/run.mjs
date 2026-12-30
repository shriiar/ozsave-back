// Loans tests: lending a housemate money, confirming, paying back, letting the rest go, leaving the house.
//   TEST_LOGIN=true NODE_ENV=stg PORT=3005 DATABASE_NAME=ozsave-test node dist/main.js   (server under test)
//   TEST_API=http://localhost:3005/api node test/loans/run.mjs                         run everything
//   node test/loans/run.mjs remove                                                     remove the fake house
// Uses its own fake house of four (loan.a…d@example.com, "Loans Test House"), rebuilt at the start.
// The big rule checked throughout: a loan never changes "who pays who", costs or goals, and only its two
// people can see or touch it. Never run against production: it refuses any database but ozsave-test.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { makeTestLogin } from '../_login.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient } = require('mongodb');
const API = process.env.TEST_API ?? 'http://localhost:3001/api';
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
const NAMES = ['A', 'B', 'C', 'D'];
const EMAIL = (n) => `loan.${n.toLowerCase()}@example.com`;
const TODAY = new Date().toISOString().slice(0, 10);

/* ------------------------------ setup ------------------------------ */
async function removeAll() {
    const users = await db.collection('users').find({ email: { $in: NAMES.map(EMAIL) } }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ name: 'Loans Test House' }).toArray();
    const hids = houses.map((h) => h._id);
    for (const c of ['costs', 'settlements', 'balances', 'billings', 'loans']) {
        await db.collection(c).deleteMany({ $or: [{ house: { $in: hids } }, { lender: { $in: ids } }, { borrower: { $in: ids } }] });
    }
    await db.collection('goals').deleteMany({ user: { $in: ids } });
    await db.collection('notifications').deleteMany({ user: { $in: ids } }).catch(() => {});
    await db.collection('houses').deleteMany({ _id: { $in: hids } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
}
if (process.argv[2] === 'remove') { await removeAll(); await client.close(); console.log('removed'); process.exit(0); }

await removeAll();
const template = await db.collection('users').findOne({ email: 'ava.tester@example.com' });
if (!template) throw new Error('Run test/seed-test-accounts.mjs first (needs ava.tester@example.com)');
const { ObjectId } = require('mongodb');
const houseId = new ObjectId();
const P = {};
for (const n of NAMES) {
    const { _id, email, name, house, houseInvitations, pushTokens, role, ...rest } = template;
    const r = await db.collection('users').insertOne({
        ...rest, name: `${n} Loan`, email: EMAIL(n), house: houseId, role: n === 'A' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
await db.collection('houses').insertOne({
    _id: houseId, name: 'Loans Test House', admin: P.A._id, members: NAMES.map((n) => P[n]._id),
    memberInvitations: [], code: 'LOA' + Math.random().toString(36).slice(2, 8).toUpperCase(), createdAt: new Date(), updatedAt: new Date(),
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
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? '  · ' + detail : ''}`);
};

const balances = async () =>
    (await db.collection('balances').find({ house: houseId }).toArray())
        .map((b) => `${NAMES.find((n) => id(n) === String(b.from))}>${NAMES.find((n) => id(n) === String(b.to))}:${b.amountCents}`)
        .sort()
        .join(',');
const costCount = () => db.collection('costs').countDocuments({ house: houseId });
const goalsOf = async (who) => JSON.stringify((await call(who, 'GET', '/goals')).data);
const loansOf = async (who) => (await call(who, 'GET', '/loans')).data;
const lent = async (who) => (await loansOf(who)).lent;
const borrowed = async (who) => (await loansOf(who)).borrowed;

/* ------------------------------ before: A owes B $600 ------------------------------ */
const cost = await call('B', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Rent share', amount: 1200, category: 'groceries', date: TODAY, paidBy: id('B'), sharedBy: [id('A'), id('B')] }] });
check('setup: B paid $1,200 split with A', cost.ok, cost.message);
const goal = await call('C', 'POST', '/goals', { name: 'Bike', target: 500, deadline: new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10) });
check('setup: C has a goal', goal.ok, goal.message);
const BAL0 = await balances();
check('setup: A owes B $600', BAL0 === 'A>B:60000', BAL0);
const COSTS0 = await costCount();
const GOALS_C0 = await goalsOf('C');

async function untouched(label) {
    const [bal, costs, goals] = [await balances(), await costCount(), await goalsOf('C')];
    check(`${label}: who pays who, costs and C's goals unchanged`, bal === BAL0 && costs === COSTS0 && goals === GOALS_C0, bal);
}

/* ------------------------------ lending ------------------------------ */
const add = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 1000, notes: 'For rent', dueDate: TODAY, clientId: 'c_loan_test_1' });
check('A lends C $1,000: waiting for C', add.ok && add.data?.status === 'waiting' && add.data?.role === 'lender' && add.data?.leftCents === 100000, add.message);
const L = add.data?._id;
const again = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 1000, clientId: 'c_loan_test_1' });
check('the same add sent again: the same loan, not two', again.ok && again.data?._id === L && (await db.collection('loans').countDocuments({ house: houseId })) === 1);
await untouched('after lending');

check('lending to yourself is refused', !(await call('A', 'POST', '/loans/add', { borrower: id('A'), amount: 5 })).ok);
check('lending to someone outside the house is refused', !(await call('A', 'POST', '/loans/add', { borrower: String(template._id), amount: 5 })).ok);
check('a pay back by date in the past is refused', !(await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, dueDate: '2020-01-01' })).ok);

/* ------------------------------ privacy ------------------------------ */
const dLoans = await loansOf('D');
check('D (not on the loan) sees no loans', dLoans.lent.length === 0 && dLoans.borrowed.length === 0);
check('B (not on the loan) sees no loans', (await lent('B')).length === 0 && (await borrowed('B')).length === 0);
check('D cannot confirm it', !(await call('D', 'PUT', `/loans/${L}/confirm`)).ok);
check('D cannot cancel it', !(await call('D', 'DELETE', `/loans/${L}`)).ok);
check('the lender cannot confirm their own loan', !(await call('A', 'PUT', `/loans/${L}/confirm`)).ok);

/* ------------------------------ confirming ------------------------------ */
const cSees = (await borrowed('C')).find((l) => l._id === L);
check('C sees it, waiting, with A as the lender', cSees?.status === 'waiting' && cSees?.role === 'borrower' && cSees?.other?._id === id('A'));
check('C cannot pay back an unconfirmed loan', !(await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 10 })).ok);
const dec = await call('C', 'PUT', `/loans/${L}/decline`);
check("C says it isn't right", dec.ok);
check('A sees it declined', (await lent('A')).find((l) => l._id === L)?.status === 'declined');
check("it's off C's list", !(await borrowed('C')).some((l) => l._id === L));
const edit = await call('A', 'PUT', `/loans/${L}`, { amount: 1000, notes: 'For rent, Dec' });
check('A changes it: waiting again', edit.ok && edit.data?.status === 'waiting', edit.message);
const conf = await call('C', 'PUT', `/loans/${L}/confirm`);
check('C confirms: active', conf.ok && conf.data?.status === 'active', conf.message);
check('a confirmed loan cannot be changed', !(await call('A', 'PUT', `/loans/${L}`, { amount: 5 })).ok);
check('a confirmed loan cannot be cancelled', !(await call('A', 'DELETE', `/loans/${L}`)).ok);
await untouched('after confirming');

/* ------------------------------ paying back ------------------------------ */
const p1 = await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 300 });
check('C says they paid back $300: waiting', p1.ok && p1.data?.paybacks?.[0]?.status === 'waiting' && p1.data?.leftCents === 100000, p1.message);
check('only one payback waiting at a time', !(await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 10 })).ok);
const pb1 = p1.data?.paybacks?.[0]?._id;
const acc = await call('A', 'PUT', `/loans/${L}/paybacks/${pb1}/accept`);
check('A accepts: $700 left', acc.ok && acc.data?.leftCents === 70000 && acc.data?.paidCents === 30000, acc.message);
check('accepting twice does nothing more', !(await call('A', 'PUT', `/loans/${L}/paybacks/${pb1}/accept`)).ok && (await lent('A')).find((l) => l._id === L)?.paidCents === 30000);
const rec = await call('A', 'POST', `/loans/${L}/received`, { amount: 200 });
check('A records "C paid me back $200": $500 left at once', rec.ok && rec.data?.leftCents === 50000, rec.message);
check('more than what is left is refused (lender)', !(await call('A', 'POST', `/loans/${L}/received`, { amount: 600 })).ok);
check('more than what is left is refused (borrower)', !(await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 600 })).ok);
const p2 = await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 100 });
const pb2 = p2.data?.paybacks?.find((p) => p.status === 'waiting')?._id;
const rej = await call('A', 'PUT', `/loans/${L}/paybacks/${pb2}/reject`);
check("A didn't get that $100: rejected, still $500 left", rej.ok && rej.data?.leftCents === 50000 && rej.data?.paybacks?.find((p) => p._id === pb2)?.status === 'rejected');
const can = await call('C', 'DELETE', `/loans/${L}/paybacks/${pb2}`);
check('C takes back the turned-down payback', can.ok && !can.data?.paybacks?.some((p) => p._id === pb2));
check('C cannot take back one that counted', !(await call('C', 'DELETE', `/loans/${L}/paybacks/${pb1}`)).ok);
check('D cannot record a payback', !(await call('D', 'POST', `/loans/${L}/received`, { amount: 1 })).ok);
check('C cannot record "received" (that is the lender)', !(await call('C', 'POST', `/loans/${L}/received`, { amount: 1 })).ok);
const recId = rec.data?.paybacks?.find((p) => p.amountCents === 20000)?._id;
const rem = await call('A', 'DELETE', `/loans/${L}/paybacks/${recId}/counted`);
check('A removes the $200 entered by mistake: $700 left again', rem.ok && rem.data?.leftCents === 70000, rem.message);
await untouched('after paybacks');

/* ------------------------------ leaving with a loan open ------------------------------ */
const cCheck = (await call('C', 'GET', '/user/leave-check')).data;
const cSettle = cCheck?.steps?.find((s) => s.key === 'settle');
check("C's leave checklist: the loan is on it, not done", cSettle && !cSettle.done && cSettle.items.some((i) => i.includes('You still owe A $700.00 on a loan')), JSON.stringify(cSettle?.items));
const aCheck = (await call('A', 'GET', '/user/leave-check')).data?.steps?.find((s) => s.key === 'settle');
check("A's checklist names the loan for A", aCheck?.items?.some((i) => i.includes('C still owes you $700.00 on a loan')), JSON.stringify(aCheck?.items));
const adminView = (await call('A', 'GET', `/admin/remove-check/${id('C')}`)).data?.steps?.find((s) => s.key === 'settle');
check('the admin removing C sees there is a loan, not who with or how much', adminView && !adminView.done && adminView.items.some((i) => i === 'C has a loan with someone to sort out first') && !adminView.items.some((i) => i.includes('$700')), JSON.stringify(adminView?.items));
const rmC = await call('A', 'PUT', `/admin/remove-user/${id('C')}`);
check('the admin cannot remove C with the loan open', !rmC.ok, rmC.message);
const cLeave = await call('C', 'PUT', '/user/leave-house');
check('C cannot leave with the loan open', !cLeave.ok && /loan/i.test(cLeave.message ?? ''), cLeave.message);

/* ------------------------------ forget the rest ------------------------------ */
check('C cannot forget the rest (only the lender)', !(await call('C', 'PUT', `/loans/${L}/forgive`)).ok);
const fg = await call('A', 'PUT', `/loans/${L}/forgive`);
check('A lets the rest go: forgiven, nothing left', fg.ok && fg.data?.status === 'forgiven' && fg.data?.leftCents === 0 && fg.data?.forgivenCents === 70000, fg.message);
check('a forgiven loan takes no more paybacks', !(await call('C', 'POST', `/loans/${L}/paybacks`, { amount: 1 })).ok);
check("it still shows (closed) on C's list", (await borrowed('C')).find((l) => l._id === L)?.status === 'forgiven');
const cSettle2 = (await call('C', 'GET', '/user/leave-check')).data?.steps?.find((s) => s.key === 'settle');
check("C's checklist: loans sorted", cSettle2?.done === true, JSON.stringify(cSettle2));
await untouched('after forgiving');

/* ------------------------------ paid back in full ------------------------------ */
const l2 = (await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 50 })).data;
await call('C', 'PUT', `/loans/${l2?._id}/confirm`);
const p3 = await call('C', 'POST', `/loans/${l2?._id}/paybacks`, { amount: 50 });
const full = await call('A', 'PUT', `/loans/${l2?._id}/paybacks/${p3.data?.paybacks?.[0]?._id}/accept`);
check('paid back in full: repaid', full.ok && full.data?.status === 'repaid' && full.data?.leftCents === 0, full.message);

/* ------------------------------ cancelling, and leaving with one unconfirmed ------------------------------ */
const l3 = (await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 20 })).data;
const del = await call('A', 'DELETE', `/loans/${l3?._id}`);
check('A cancels an unconfirmed loan: gone', del.ok && !(await db.collection('loans').findOne({ _id: new ObjectId(l3?._id) })));
const l4 = (await call('A', 'POST', '/loans/add', { borrower: id('D'), amount: 20 })).data;
const dLeave = await call('D', 'PUT', '/user/leave-house');
check('D leaves with an unconfirmed loan: allowed, and the loan goes', dLeave.ok && !(await db.collection('loans').findOne({ _id: new ObjectId(l4?._id) })), dLeave.message);
await untouched('at the end');

/* ------------------------------ done ------------------------------ */
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('Failed:\n  ' + failures.join('\n  ')); process.exit(1); }
