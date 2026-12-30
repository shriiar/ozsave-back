// Loans tests: a loan counts as soon as it's added; only the person who added it changes or deletes it;
// payments by either person; loans with someone outside the app; no house needed; leaving the house splits a
// loan into a private copy each, and what's still owed becomes loans; deleting an account keeps loans for the
// other person; app versions from before still work.
//   TEST_LOGIN=true NODE_ENV=stg PORT=3005 DATABASE_NAME=ozsave-test node dist/main.js   (server under test)
//   TEST_API=http://localhost:3005/api node test/loans/run.mjs                         run everything
//   node test/loans/run.mjs remove                                                     remove the fake people
// Uses its own fake house of four (loan.a…d@example.com, "Loans Test House") and E with no house, rebuilt at
// the start. The big rule checked throughout: a loan never changes "who owes whom", costs or goals, and only
// its people can see or touch it. Never run against production: it refuses any database but ozsave-test.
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
const EMAIL = (n) => `loan.${n.toLowerCase()}@example.com`;
const TODAY = new Date().toLocaleDateString('en-CA', { timeZone: 'Australia/Melbourne' });
const daysAgo = (n) => new Date(Date.parse(`${TODAY}T12:00:00Z`) - n * 86_400_000).toISOString().slice(0, 10);

/* ------------------------------ setup ------------------------------ */
async function removeAll() {
    const users = await db.collection('users').find({ $or: [{ email: { $in: NAMES.map(EMAIL) } }, { name: { $in: NAMES.map((n) => `${n} Loan`) }, deletedAt: { $ne: null } }] }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ name: 'Loans Test House' }).toArray();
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
        ...rest, name: `${n} Loan`, email: EMAIL(n), house: n === 'E' ? null : houseId, role: n === 'A' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
await db.collection('houses').insertOne({
    _id: houseId, name: 'Loans Test House', admin: P.A._id, members: IN_HOUSE.map((n) => P[n]._id),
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
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? '  · ' + String(detail).slice(0, 200) : ''}`);
};
const refused = (r) => !r.ok && r.status >= 400 && r.status < 500;

const balances = async () =>
    (await db.collection('balances').find({ house: houseId }).toArray())
        .map((b) => `${NAMES.find((n) => id(n) === String(b.from))}>${NAMES.find((n) => id(n) === String(b.to))}:${b.amountCents}`)
        .sort()
        .join(',');
const costCount = () => db.collection('costs').countDocuments({ house: houseId });
const goalsOf = async (who) => JSON.stringify((await call(who, 'GET', '/goals')).data);
const loansOf = async (who) => (await call(who, 'GET', '/loans')).data;
const all = async (who) => { const l = await loansOf(who); return [...(l?.lent ?? []), ...(l?.borrowed ?? [])]; };
const find = async (who, lid) => (await all(who)).find((l) => l._id === lid);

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
    check(`${label}: who owes whom, costs and C's goals unchanged`, bal === BAL0 && costs === COSTS0 && goals === GOALS_C0, bal);
}

/* ------------------------------ adding: counts straight away ------------------------------ */
const add = await call('A', 'POST', '/loans/add', { direction: 'lent', person: id('C'), amount: 1000, notes: 'For rent', dueDate: TODAY, clientId: 'c_loan_test_1' });
const L = add.data?._id;
check('A lent C $1,000: counts straight away (active), A added it', add.ok && add.data?.status === 'active' && add.data?.role === 'lender' && add.data?.mine === true && add.data?.outside === false && add.data?.leftCents === 100000, add.message);
const again = await call('A', 'POST', '/loans/add', { person: id('C'), amount: 1000, clientId: 'c_loan_test_1' });
check('the same add sent again: the same loan, not two', again.ok && again.data?._id === L && (await db.collection('loans').countDocuments({ owner: P.A._id })) === 1);
const cSees = await find('C', L);
check('C sees it straight away, as the borrower, not theirs to change', cSees?.status === 'active' && cSees?.role === 'borrower' && cSees?.mine === false && cSees?.other?._id === id('A') && cSees?.other?.name === 'A Loan');
await untouched('after lending');

const oldApp = await call('B', 'POST', '/loans/add', { borrower: id('D'), amount: 25 });
check('an app version from before ("borrower") still adds a loan: B lent D $25', oldApp.ok && oldApp.data?.role === 'lender' && oldApp.data?.other?._id === id('D') && oldApp.data?.status === 'active', oldApp.message);
const brw = await call('D', 'POST', '/loans/add', { direction: 'borrowed', person: id('B'), amount: 40, notes: 'Taxi' });
check('"I borrowed $40 from B" (D): D is the borrower and the one who added it', brw.ok && brw.data?.role === 'borrower' && brw.data?.mine === true && brw.data?.other?._id === id('B'), brw.message);
const bSeesBrw = await find('B', brw.data?._id);
check('B sees it as money they lent, not theirs to change', bSeesBrw?.role === 'lender' && bSeesBrw?.mine === false);

check('lending to yourself is refused', refused(await call('A', 'POST', '/loans/add', { person: id('A'), amount: 5 })));
check('a person outside your house is refused (type their name instead)', refused(await call('A', 'POST', '/loans/add', { person: id('E'), amount: 5 })));
check('a pay back by date in the past is refused', refused(await call('A', 'POST', '/loans/add', { person: id('C'), amount: 5, dueDate: '2020-01-01' })));
check('no person and no name is refused', refused(await call('A', 'POST', '/loans/add', { amount: 5 })));
check('a blank name is refused', refused(await call('A', 'POST', '/loans/add', { name: '    ', amount: 5 })));
check('a 61-letter name is refused', refused(await call('A', 'POST', '/loans/add', { name: 'x'.repeat(61), amount: 5 })));
check('an odd direction is refused', refused(await call('A', 'POST', '/loans/add', { direction: 'gift', name: 'Mum', amount: 5 })));

/* ------------------------------ privacy ------------------------------ */
check('D (not on the loan) does not see it', !(await find('D', L)));
check('E (another person, no house) does not see it', !(await find('E', L)));
for (const [m, p, b, what] of [
    ['PUT', `/loans/${L}`, { amount: 5 }, 'change it'], ['DELETE', `/loans/${L}`, null, 'delete it'],
    ['POST', `/loans/${L}/payments`, { amount: 5 }, 'add a payment'], ['POST', `/loans/${L}/wrong`, {}, 'send "it\'s wrong"'],
]) check(`D cannot ${what}`, refused(await call('D', m, p, b)));

/* ------------------------------ only the person who added it changes it ------------------------------ */
const cEdit = await call('C', 'PUT', `/loans/${L}`, { amount: 10 });
check("C (didn't add it) cannot change the total", refused(cEdit) && /A added this loan/.test(cEdit.message ?? ''), cEdit.message);
check('…nor the note', refused(await call('C', 'PUT', `/loans/${L}`, { notes: 'x' })));
check('…nor the date', refused(await call('C', 'PUT', `/loans/${L}`, { dueDate: null })));
check('…nor delete it', refused(await call('C', 'DELETE', `/loans/${L}`)));
const wrong = await call('C', 'POST', `/loans/${L}/wrong`, { message: 'It was $100' });
check('C tells A it\'s wrong: sent, and nothing changes', wrong.ok && wrong.data?.sent === true && (await find('A', L))?.amountCents === 100000, wrong.message);
check('A cannot send "it\'s wrong" on a loan A added', refused(await call('A', 'POST', `/loans/${L}/wrong`, {})));
const aEdit = await call('A', 'PUT', `/loans/${L}`, { notes: 'For rent, Dec', dueDate: null });
check('A changes the note and takes the date off', aEdit.ok && aEdit.data?.note === 'For rent, Dec' && aEdit.data?.dueDate === null, aEdit.message);

/* ------------------------------ payments ------------------------------ */
const p1 = await call('C', 'POST', `/loans/${L}/payments`, { amount: 300, notes: 'Cash' });
const P1 = p1.data?.paybacks?.[0]?._id;
check('C paid back $300: counts at once, $700 left', p1.ok && p1.data?.leftCents === 70000 && p1.data?.paybacks?.[0]?.byMe === true && p1.data?.paybacks?.[0]?.canChange === true, p1.message);
const aSeesP1 = (await find('A', L))?.paybacks?.find((p) => p._id === P1);
check('A sees it: added by C, and A can change it (A added the loan)', aSeesP1?.byMe === false && aSeesP1?.byName === 'C Loan' && aSeesP1?.canChange === true && aSeesP1?.status === 'accepted');
const p2 = await call('A', 'POST', `/loans/${L}/payments`, { amount: 200, date: daysAgo(3) });
const P2 = p2.data?.paybacks?.find((p) => p.amountCents === 20000)?._id;
check('A records $200 from 3 days ago: $500 left', p2.ok && p2.data?.leftCents === 50000, p2.message);
const cSeesP2 = (await find('C', L))?.paybacks?.find((p) => p._id === P2);
check("C sees A's payment, and can't change it", cSeesP2?.byMe === false && cSeesP2?.byName === 'A Loan' && cSeesP2?.canChange === false);
check('more than what is left is refused', refused(await call('C', 'POST', `/loans/${L}/payments`, { amount: 600 })));
check('a payment in the future is refused', refused(await call('C', 'POST', `/loans/${L}/payments`, { amount: 1, date: '2099-01-01' })));
const e1 = await call('C', 'PUT', `/loans/${L}/payments/${P1}`, { amount: 250 });
check('C changes their own $300 to $250: $550 left', e1.ok && e1.data?.leftCents === 55000, e1.message);
check("C cannot change A's payment", refused(await call('C', 'PUT', `/loans/${L}/payments/${P2}`, { amount: 1 })));
check("C cannot delete A's payment", refused(await call('C', 'DELETE', `/loans/${L}/payments/${P2}`)));
const e2 = await call('A', 'PUT', `/loans/${L}/payments/${P1}`, { amount: 300 });
check("A (added the loan) fixes C's payment back to $300: $500 left", e2.ok && e2.data?.leftCents === 50000, e2.message);
check('a payment changed to more than what is left is refused', refused(await call('A', 'PUT', `/loans/${L}/payments/${P1}`, { amount: 900 })));
check('a payment that is not on this loan is refused', refused(await call('A', 'PUT', `/loans/${L}/payments/${new ObjectId()}`, { amount: 1 })));
await untouched('after payments');

/* ------------------------------ the total ------------------------------ */
const low = await call('A', 'PUT', `/loans/${L}`, { amount: 400 });
check('the total below what has been paid ($500) is refused', refused(low) && /\$500\.00 has already been paid/.test(low.message ?? ''), low.message);
const toPaid = await call('A', 'PUT', `/loans/${L}`, { amount: 500 });
check('the total lowered to what has been paid: paid back, nothing left', toPaid.ok && toPaid.data?.status === 'repaid' && toPaid.data?.leftCents === 0, toPaid.message);
check('a paid back loan takes no more payments', refused(await call('C', 'POST', `/loans/${L}/payments`, { amount: 1 })));
check('it still shows, paid back, for C', (await find('C', L))?.status === 'repaid');
const up = await call('A', 'PUT', `/loans/${L}`, { amount: 1000 });
check('the total raised again: open again, $500 left', up.ok && up.data?.status === 'active' && up.data?.leftCents === 50000, up.message);
const full = await call('C', 'POST', `/loans/${L}/payments`, { amount: 500 });
const P3 = full.data?.paybacks?.find((p) => p.amountCents === 50000)?._id;
check('C pays the last $500: paid back', full.ok && full.data?.status === 'repaid' && full.data?.leftCents === 0, full.message);
const undo = await call('C', 'DELETE', `/loans/${L}/payments/${P3}`);
check('C deletes that $500 payment: open again, $500 left', undo.ok && undo.data?.status === 'active' && undo.data?.leftCents === 50000, undo.message);
await untouched('after changing the total');

/* ------------------------------ someone outside the app ------------------------------ */
const mum = await call('A', 'POST', '/loans/add', { name: '  Mum  ', amount: 50, dueDate: TODAY });
const M = mum.data?._id;
check('A lent Mum $50 (by name): only A, the name kept', mum.ok && mum.data?.outside === true && mum.data?.other?.name === 'Mum' && mum.data?.other?._id === null && mum.data?.mine === true, mum.message);
check('nobody else sees it (C, D, E)', !(await find('C', M)) && !(await find('D', M)) && !(await find('E', M)));
const mp = await call('A', 'POST', `/loans/${M}/payments`, { amount: 20 });
check('A records Mum paid back $20', mp.ok && mp.data?.leftCents === 3000, mp.message);
const rn = await call('A', 'PUT', `/loans/${M}`, { name: 'Mum and Dad' });
check('A changes the name', rn.ok && rn.data?.other?.name === 'Mum and Dad', rn.message);
check("a housemate's name can't be changed", refused(await call('A', 'PUT', `/loans/${L}`, { name: 'Zed' })));
const fromDad = await call('A', 'POST', '/loans/add', { direction: 'borrowed', name: 'Dad', amount: 80 });
check('"I borrowed $80 from Dad": A is the borrower', fromDad.ok && fromDad.data?.role === 'borrower' && fromDad.data?.outside === true && fromDad.data?.other?.name === 'Dad', fromDad.message);

/* ------------------------------ no house ------------------------------ */
const eAdd = await call('E', 'POST', '/loans/add', { name: 'Sam', amount: 30 });
check('E (no house) lent Sam $30', eAdd.ok && eAdd.data?.outside === true, eAdd.message);
const eList = await loansOf('E');
check("E's list has it", eList?.lent?.length === 1 && eList.borrowed.length === 0);
check('E (no house) cannot pick a person in the app', refused(await call('E', 'POST', '/loans/add', { person: id('A'), amount: 5 })));

/* ------------------------------ 20 open loans between two people ------------------------------ */
await db.collection('loans').insertMany(Array.from({ length: 19 }, () => ({ owner: P.B._id, lender: P.B._id, borrower: P.D._id, otherName: null, amountCents: 100, paidCents: 0, forgivenCents: 0, status: 'active', paybacks: [], createdAt: new Date(), updatedAt: new Date() })));
const cap = await call('D', 'POST', '/loans/add', { direction: 'lent', person: id('B'), amount: 1 });
check('B and D already have 21 open loans: one more is refused', refused(cap) && /20 loans open/.test(cap.message ?? ''), cap.message);
check('…but D can still add one with someone outside the app', (await call('D', 'POST', '/loans/add', { name: 'Kim', amount: 1 })).ok);
await db.collection('loans').deleteMany({ owner: P.B._id, amountCents: 100 });

/* ------------------------------ leaving the house: a private copy each ------------------------------ */
const cBefore = await find('C', L);
const cCheck = (await call('C', 'GET', '/user/leave-check')).data;
check("C's leave check: allowed, and says the loan with A becomes C's own", cCheck?.canLeave === true && JSON.stringify(cCheck?.loansSplit) === '["A"]' && (cCheck?.toLoans ?? []).length === 0 && !(cCheck?.steps ?? []).some((st) => st.key === 'settle'), JSON.stringify(cCheck)?.slice(0, 240));
const cLeave = await call('C', 'PUT', '/user/leave-house');
check('C leaves the house with a loan open: allowed', cLeave.ok, cLeave.message);
const aAfter = await find('A', L);
check("A keeps the same loan, now only A's: C by name, from the house", aAfter?.leftCents === 50000 && aAfter?.outside === true && aAfter?.mine === true && aAfter?.other?._id === null && aAfter?.other?.name === 'C Loan' && aAfter?.fromHouse === 'Loans Test House' && aAfter?.leftover === false, JSON.stringify(aAfter)?.slice(0, 240));
check("A's copy keeps the note, date and payments", aAfter?.note === cBefore?.note && aAfter?.dueDate === cBefore?.dueDate && aAfter?.paybacks?.length === cBefore?.paybacks?.length);
check('…and the phone tag (A added it)', !!(await db.collection('loans').findOne({ _id: new ObjectId(L), clientId: 'c_loan_test_1' })));
const cList = await all('C');
const cCopy = cList.find((l) => l.other?.name === 'A Loan');
check("C has their own copy: A by name, C's to change, same amounts and payments", cList.length === 1 && cCopy?._id !== L && cCopy?.role === 'borrower' && cCopy?.mine === true && cCopy?.outside === true && cCopy?.leftCents === 50000 && cCopy?.paybacks?.length === cBefore?.paybacks?.length && cCopy?.fromHouse === 'Loans Test House', JSON.stringify(cCopy)?.slice(0, 240));
check('C can no longer touch the original', refused(await call('C', 'POST', `/loans/${L}/payments`, { amount: 10 })));
const afterLeave = await call('C', 'POST', `/loans/${cCopy?._id}/payments`, { amount: 10 });
check("C adds a payment on C's copy: only C's copy changes", afterLeave.ok && afterLeave.data?.leftCents === 49000 && (await find('A', L))?.leftCents === 50000, afterLeave.message);
check('A can still change their copy', (await call('A', 'PUT', `/loans/${L}`, { notes: 'Rent' })).ok && (await find('C', cCopy?._id))?.note === cBefore?.note);
check('…but A cannot start a new loan with C (not housemates now)', refused(await call('A', 'POST', '/loans/add', { person: id('C'), amount: 5 })));

/* ------------------------------ deleting a loan ------------------------------ */
const tmp = (await call('A', 'POST', '/loans/add', { person: id('D'), amount: 15 })).data;
const del = await call('A', 'DELETE', `/loans/${tmp?._id}`);
check('A deletes a loan A added: gone for both', del.ok && !(await find('D', tmp?._id)) && !(await db.collection('loans').findOne({ _id: new ObjectId(tmp?._id) })));

/* ------------------------------ app versions from before ------------------------------ */
const old1 = await call('C', 'PUT', `/loans/${L}/confirm`);
check('confirm (from before) is refused with a clear message', refused(old1) && /Update the app/.test(old1.message ?? ''), old1.message);
const ol = (await call('D', 'POST', '/loans/add', { person: id('A'), amount: 60 })).data;
const rec = await call('D', 'POST', `/loans/${ol?._id}/received`, { amount: 10 });
check('"paid me back" (from before) adds a payment', rec.ok && rec.data?.leftCents === 5000, rec.message);
const askOld = await call('A', 'POST', `/loans/${ol?._id}/paybacks`, { amount: 5 });
check('"I paid back" (from before) adds a payment that counts', askOld.ok && askOld.data?.leftCents === 4500, askOld.message);
const fg = await call('D', 'PUT', `/loans/${ol?._id}/forgive`);
check('"Forget the rest" (from before): the total becomes what was paid, paid back', fg.ok && fg.data?.status === 'repaid' && fg.data?.amountCents === 1500, fg.message);
const ol2 = (await call('D', 'POST', '/loans/add', { person: id('A'), amount: 7 })).data;
const fg2 = await call('D', 'PUT', `/loans/${ol2?._id}/forgive`);
check('"Forget the rest" with nothing paid: the loan goes', fg2.ok && !(await db.collection('loans').findOne({ _id: new ObjectId(ol2?._id) })), fg2.message);
check('"Forget the rest" by the person who did not add it is refused', refused(await call('B', 'PUT', `/loans/${brw.data?._id}/forgive`)));
await untouched('at the end');

/* ------------------------------ deleting an account ------------------------------ */
const dLent = (await call('D', 'POST', '/loans/add', { person: id('A'), amount: 70 })).data;
await call('A', 'POST', `/loans/${dLent?._id}/payments`, { amount: 10 });
const aLent = (await call('A', 'POST', '/loans/add', { person: id('D'), amount: 33 })).data;
const dPat = (await call('D', 'POST', '/loans/add', { name: 'Pat', amount: 5 })).data;
const gone = await call('D', 'POST', '/user/delete-account', {});
check('D deletes their account (loans open)', gone.ok, gone.message);
const aSees = await find('A', dLent?._id);
check("A keeps the loan from D (same one), with D's name only, and it's now A's to change", aSees?.outside === true && aSees?.other?.name === 'D Loan' && aSees?.other?._id === null && aSees?.mine === true && aSees?.leftCents === 6000, JSON.stringify(aSees)?.slice(0, 200));
check("none of D's own copies are left", (await db.collection('loans').countDocuments({ $or: [{ owner: P.D._id }, { lender: P.D._id }, { borrower: P.D._id }] })) === 0);
check('A can change it now', (await call('A', 'PUT', `/loans/${dLent?._id}`, { notes: 'From D' })).ok);
const aSees2 = await find('A', aLent?._id);
check("A's loan to D stays, with D's name", aSees2?.outside === true && aSees2?.other?.name === 'D Loan' && aSees2?.mine === true);
check("D's loan with Pat (only D's) is gone", !(await db.collection('loans').findOne({ _id: new ObjectId(dPat?._id) })));
const bKeeps = await find('B', brw.data?._id);
check("B keeps the $40 D borrowed, now B's to change", bKeeps?.outside === true && bKeeps?.other?.name === 'D Loan' && bKeeps?.mine === true);

/* ------------------------------ removed: what's owed becomes loans ------------------------------ */
// A still owes B $600 from the start, and A lent B $20 (both are on it). A, the admin, removes B.
const ab = (await call('A', 'POST', '/loans/add', { person: id('B'), amount: 20 })).data;
const bCheck = (await call('B', 'GET', '/user/leave-check')).data;
check("B's leave check: allowed, A's $600 becomes a loan, and the loan with A splits", bCheck?.canLeave === true && JSON.stringify(bCheck?.toLoans) === '["A owes you $600.00"]' && JSON.stringify(bCheck?.loansSplit) === '["A"]', JSON.stringify(bCheck)?.slice(0, 240));
const rCheck = (await call('A', 'GET', `/admin/remove-check/${id('B')}`)).data;
check("the admin's remove check says the same about B", rCheck?.canRemove === true && JSON.stringify(rCheck?.toLoans) === '["You owe B $600.00"]' && JSON.stringify(rCheck?.loansSplit) === '["A"]', JSON.stringify(rCheck)?.slice(0, 240));
const rm = await call('A', 'PUT', `/admin/remove-user/${id('B')}`);
check('A removes B with $600 still owed: allowed', rm.ok, rm.message);
check('who owes whom: nothing left between A and B', (await balances()) === '', await balances());
const aOwes = (await all('A')).find((l) => l.leftover);
check('A has a loan "A owes B $600": A borrowed, B by name, left over from the house, A\'s to change',
    aOwes?.role === 'borrower' && aOwes?.amountCents === 60000 && aOwes?.leftCents === 60000 && aOwes?.outside === true && aOwes?.mine === true && aOwes?.other?.name === 'B Loan' && aOwes?.fromHouse === 'Loans Test House', JSON.stringify(aOwes)?.slice(0, 240));
const bOwed = (await all('B')).find((l) => l.leftover);
check('B has their own: "A owes B $600", B lent, A by name', bOwed?.role === 'lender' && bOwed?.amountCents === 60000 && bOwed?.outside === true && bOwed?.mine === true && bOwed?.other?.name === 'A Loan' && bOwed?._id !== aOwes?._id, JSON.stringify(bOwed)?.slice(0, 240));
const abA = await find('A', ab?._id);
const abB = (await all('B')).find((l) => !l.leftover && l.amountCents === 2000);
check('the $20 A lent B: A keeps it, B gets a copy', abA?.outside === true && abA?.other?.name === 'B Loan' && abB?.outside === true && abB?.role === 'borrower' && abB?._id !== ab?._id);
check("no loan left that both A and B are on", (await db.collection('loans').countDocuments({ lender: { $in: [P.A._id, P.B._id] }, borrower: { $in: [P.A._id, P.B._id] } })) === 0);
const bPays = await call('B', 'POST', `/loans/${bOwed?._id}/payments`, { amount: 100 });
check("B records $100 from A: only B's copy changes", bPays.ok && bPays.data?.leftCents === 50000 && (await find('A', aOwes?._id))?.leftCents === 60000, bPays.message);
check("A can lower their copy's total", (await call('A', 'PUT', `/loans/${aOwes?._id}`, { amount: 500 })).ok);
check('the costs that made the $600 are untouched', (await costCount()) === COSTS0);

/* ------------------------------ done ------------------------------ */
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (fail) { console.log('Failed:\n  ' + failures.join('\n  ')); process.exit(1); }
