// test/loans/security.mjs
//
// TEST ONLY. Tries to misuse loans the way a curious or hostile housemate might, against a LOCAL test
// server on the ozsave-test database:
//   - acting on a loan you're not on (same house, another house, signed out, a forged sign-in)
//   - the lender doing the borrower's part and the other way round, a payback from another loan
//   - bad input: odd amounts, a NoSQL-style object, fields the app never sends, broken dates, long notes
//   - doing the same thing many times at once (paying back more than is owed, accepting twice)
//   - what the answers give away (emails, whether a loan exists)
//   - leaving the house or deleting the account with a loan open
// Makes its own fake people ("Sec A/B/C/E", sec.*@example.com) and removes them at the end.
//   TEST_API=http://localhost:3005/api node test/loans/security.mjs        (node ... remove  to clean up)
// The server allows 300 requests a minute from one address; this uses about 250.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { makeTestLogin } from '../_login.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');
const jwt = require('jsonwebtoken');
const API = process.env.TEST_API ?? 'http://localhost:3005/api';
if (!/^http:\/\/(localhost|127\.0\.0\.1)/.test(API)) throw new Error('Only ever run this against a local test server');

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
const testLogin = makeTestLogin(env, db.collection('users'));

const NAMES = ['A', 'B', 'C', 'E'];
const EMAIL = (n) => `sec.${n.toLowerCase()}@example.com`;
const HOUSE_NAMES = ['Sec Test House', 'Sec Other House'];

async function removeAll() {
    const users = await db.collection('users').find({ email: { $in: NAMES.map(EMAIL) } }).toArray();
    const ids = users.map((u) => u._id);
    const hids = (await db.collection('houses').find({ name: { $in: HOUSE_NAMES } }).toArray()).map((h) => h._id);
    for (const c of ['costs', 'settlements', 'balances', 'billings', 'loans']) {
        await db.collection(c).deleteMany({ $or: [{ house: { $in: hids } }, { lender: { $in: ids } }, { borrower: { $in: ids } }] });
    }
    await db.collection('notifications').deleteMany({ user: { $in: ids } }).catch(() => {});
    await db.collection('houses').deleteMany({ _id: { $in: hids } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
}
if (process.argv[2] === 'remove') { await removeAll(); await client.close(); console.log('removed'); process.exit(0); }

await removeAll();
const template = await db.collection('users').findOne({ email: 'ava.tester@example.com' });
if (!template) throw new Error('Run test/seed-test-accounts.mjs first (needs ava.tester@example.com)');
const house = new ObjectId();
const other = new ObjectId();
const P = {};
for (const n of NAMES) {
    const { _id, email, name, house: _h, houseInvitations, pushTokens, role, ...rest } = template;
    const r = await db.collection('users').insertOne({
        ...rest, name: `Sec ${n}`, email: EMAIL(n), house: n === 'E' ? other : house, role: n === 'A' || n === 'E' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
const code = () => 'SEC' + Math.random().toString(36).slice(2, 8).toUpperCase();
await db.collection('houses').insertMany([
    { _id: house, name: HOUSE_NAMES[0], admin: P.A._id, members: [P.A._id, P.B._id, P.C._id], memberInvitations: [], code: code(), createdAt: new Date(), updatedAt: new Date() },
    { _id: other, name: HOUSE_NAMES[1], admin: P.E._id, members: [P.E._id], memberInvitations: [], code: code(), createdAt: new Date(), updatedAt: new Date() },
]);
const id = (n) => String(P[n]._id);

async function raw(token, method, p, body, rawBody) {
    const r = await fetch(API + p, {
        method,
        headers: { ...(token ? { Authorization: 'Bearer ' + token } : {}), 'Content-Type': 'application/json' },
        body: rawBody ?? (body ? JSON.stringify(body) : undefined),
    });
    const text = await r.text();
    let j = {};
    try { j = JSON.parse(text); } catch { }
    return { status: r.status, ok: r.ok, data: j.data, message: Array.isArray(j.message) ? j.message.join('; ') : j.message, text };
}
const call = (who, method, p, body) => raw(P[who].token, method, p, body);

let pass = 0, fail = 0;
const failures = [];
const check = (what, ok, detail = '') => {
    ok ? pass++ : (fail++, failures.push(what));
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? '  · ' + String(detail).slice(0, 160) : ''}`);
};
const loanDoc = (lid) => db.collection('loans').findOne({ _id: new ObjectId(lid) });
const snap = async (lid) => JSON.stringify(await loanDoc(lid));
/** Refused, and not with a server crash (a 500 would mean something unexpected happened) */
const refused = (r) => !r.ok && r.status >= 400 && r.status < 500;

// A $1,000 loan from A to B, confirmed
const add = await call('A', 'POST', '/loans/add', { borrower: id('B'), amount: 1000, notes: 'Sec loan' });
const L = add.data?._id;
check('setup: A lends B $1,000', add.ok && !!L, add.message);
check('setup: B confirms', (await call('B', 'PUT', `/loans/${L}/confirm`)).ok);

/* ---------------- 1. people who aren't on the loan ---------------- */
const before = await snap(L);
const fakePb = new ObjectId().toString();
const attacks = [
    ['PUT', `/loans/${L}/confirm`], ['PUT', `/loans/${L}/decline`], ['DELETE', `/loans/${L}`], ['PUT', `/loans/${L}`, { amount: 1 }],
    ['POST', `/loans/${L}/received`, { amount: 1000 }], ['PUT', `/loans/${L}/forgive`], ['POST', `/loans/${L}/paybacks`, { amount: 1 }],
    ['PUT', `/loans/${L}/paybacks/${fakePb}/accept`], ['PUT', `/loans/${L}/paybacks/${fakePb}/reject`],
    ['DELETE', `/loans/${L}/paybacks/${fakePb}/counted`], ['DELETE', `/loans/${L}/paybacks/${fakePb}`],
];
for (const who of ['C', 'E']) {
    let all = true;
    const bad = [];
    for (const [m, p, b] of attacks) {
        const r = await call(who, m, p, b);
        if (!refused(r)) { all = false; bad.push(`${m} ${p} → ${r.status}`); }
    }
    check(`${who === 'C' ? 'a housemate not on the loan (C)' : 'someone in another house (E)'} can do none of the ${attacks.length} actions`, all, bad.join(', '));
    const list = await call(who, 'GET', '/loans');
    check(`${who} can't see it in their list`, list.ok && !JSON.stringify(list.data).includes(L));
}
check('the loan is exactly as it was after all that', (await snap(L)) === before);

// Signed out, or a made-up sign-in
check('signed out: refused (401)', (await raw(null, 'GET', '/loans')).status === 401);
check('signed out: cannot act (401)', (await raw(null, 'PUT', `/loans/${L}/forgive`)).status === 401);
const forged = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0 }, 'not-the-real-secret', { algorithm: 'HS256', expiresIn: '1h' });
check('a sign-in signed with a guessed secret: refused (401)', (await raw(forged, 'PUT', `/loans/${L}/forgive`)).status === 401);
const none = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0 }, '', { algorithm: 'none' });
check('an unsigned sign-in ("alg: none"): refused (401)', (await raw(none, 'PUT', `/loans/${L}/forgive`)).status === 401);
const expired = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0, exp: Math.floor(Date.now() / 1000) - 60 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256' });
check('an expired sign-in: refused (401)', (await raw(expired, 'GET', '/loans')).status === 401);

/* ---------------- 2. the wrong side of the loan ---------------- */
check('the borrower cannot forgive their own loan', refused(await call('B', 'PUT', `/loans/${L}/forgive`)));
check('the borrower cannot record "paid me back" for themselves', refused(await call('B', 'POST', `/loans/${L}/received`, { amount: 1000 })));
check('the borrower cannot change the amount', refused(await call('B', 'PUT', `/loans/${L}`, { amount: 1 })));
check('the borrower cannot delete the loan', refused(await call('B', 'DELETE', `/loans/${L}`)));
const ask = await call('B', 'POST', `/loans/${L}/paybacks`, { amount: 100 });
const PB = (await loanDoc(L)).paybacks.find((p) => p.status === 'waiting')?._id?.toString();
check('setup: B asks A to accept $100', ask.ok && !!PB, ask.message);
check('the borrower cannot accept their own payback', refused(await call('B', 'PUT', `/loans/${L}/paybacks/${PB}/accept`)));
check('the lender cannot send a payback for the borrower', refused(await call('A', 'POST', `/loans/${L}/paybacks`, { amount: 100 })));
check('the lender cannot confirm or decline for the borrower', refused(await call('A', 'PUT', `/loans/${L}/confirm`)) && refused(await call('A', 'PUT', `/loans/${L}/decline`)));
check('a confirmed loan cannot be changed or deleted by the lender', refused(await call('A', 'PUT', `/loans/${L}`, { amount: 1 })) && refused(await call('A', 'DELETE', `/loans/${L}`)));

// A payback id from another loan
const add2 = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 50 });
const L2 = add2.data?._id;
await call('C', 'PUT', `/loans/${L2}/confirm`);
check("a payback from B's loan can't be accepted through C's loan", refused(await call('A', 'PUT', `/loans/${L2}/paybacks/${PB}/accept`)));
check("…or cancelled by C", refused(await call('C', 'DELETE', `/loans/${L2}/paybacks/${PB}`)));
check("B's payback is still waiting, untouched", (await loanDoc(L)).paybacks.find((p) => String(p._id) === PB)?.status === 'waiting');

/* ---------------- 3. bad input ---------------- */
// "100" and true are turned into numbers by the server (every route does this) and then still have to pass
// the $0.01–$1,000,000 limits, so they're not listed here.
const badAmounts = [-50, 0, 0.001, 'abc', '-5', '1e9', null, 1e309, 1000000.01, { $gt: 0 }, [100], [], {}];
let allBad = true;
const leaked = [];
for (const amount of badAmounts) {
    const r = await raw(P.A.token, 'POST', '/loans/add', null, `{"borrower":"${id('C')}","amount":${typeof amount === 'string' ? JSON.stringify(amount) : JSON.stringify(amount) ?? 'null'}}`);
    if (!refused(r)) { allBad = false; leaked.push(`${JSON.stringify(amount)} → ${r.status}`); }
}
check(`odd amounts are all refused (${badAmounts.length} kinds: negative, 0, $0.001, text, huge, objects, lists…)`, allBad, leaked.join(', '));
check('a NoSQL-style object as the borrower is refused', refused(await call('A', 'POST', '/loans/add', { borrower: { $ne: null }, amount: 5 })));
check('a NoSQL-style object in the loan id is refused', refused(await raw(P.A.token, 'PUT', `/loans/${encodeURIComponent('{"$gt":""}')}/forgive`)));
check('a payback amount as an object is refused', refused(await call('A', 'POST', `/loans/${L}/received`, { amount: { $gt: 0 } })));

// Fields the app never sends: ignored, not saved
const sneaky = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 20, status: 'active', paidCents: 2000, lender: id('C'), house: String(other), forgivenCents: 5, remindedAt: '2020-01-01' });
const sd = sneaky.data?._id ? await loanDoc(sneaky.data._id) : null;
check('extra fields (status, paidCents, lender, house…) are ignored', sneaky.ok && sd?.status === 'waiting' && sd?.paidCents === 0 && String(sd?.lender) === id('A') && String(sd?.house) === String(house) && !sd?.forgivenCents, sneaky.message);
if (sneaky.data?._id) {
    const ed = await call('A', 'PUT', `/loans/${sneaky.data._id}`, { amount: 25, status: 'repaid', paidCents: 2500, borrower: id('E') });
    const ed2 = await loanDoc(sneaky.data._id);
    check('…also when changing a loan (status, paidCents, borrower ignored)', ed.ok && ed2.status === 'waiting' && ed2.paidCents === 0 && String(ed2.borrower) === id('C'), ed.message);
}

const badDates = ['2027-13-45', '2027-02-30', '27-01-01', '2027-1-1', '2020-01-01', '9999-12-31', "2027-01-01'; drop", { $gt: '' }];
let datesBad = true;
const okDates = [];
for (const dueDate of badDates) {
    const r = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, dueDate });
    if (!refused(r)) { datesBad = false; okDates.push(`${JSON.stringify(dueDate)} → ${r.status}`); }
}
check(`broken or out-of-range pay-back-by dates are refused (${badDates.length} kinds)`, datesBad, okDates.join(', '));
check('a 201-letter note is refused', refused(await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, notes: 'x'.repeat(201) })));
const html = '<script>alert(1)</script><img src=x onerror=alert(1)>';
const h = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, notes: html });
check('a note with HTML is kept as plain text (the app never runs it)', h.ok && h.data?.note === html);
check('a badly formed JSON body is refused cleanly', refused(await raw(P.A.token, 'POST', '/loans/add', null, '{"borrower":')));
const longClient = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, clientId: 'a'.repeat(65) });
const weirdClient = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 5, clientId: '../$where' });
check('a too-long or odd clientId is refused', refused(longClient) && refused(weirdClient));

// Someone else's clientId gives them nothing
const tagA = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 7, clientId: 'c_sec_shared' });
const tagC = await call('C', 'POST', '/loans/add', { borrower: id('A'), amount: 9, clientId: 'c_sec_shared' });
check("using another person's clientId makes your own loan, it doesn't hand you theirs", tagA.ok && tagC.ok && tagA.data?._id !== tagC.data?._id && tagC.data?.role === 'lender' && tagC.data?.amount === 9);

/* ---------------- 4. many at once ---------------- */
const add3 = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 1000 });
const L3 = add3.data?._id;
await call('C', 'PUT', `/loans/${L3}/confirm`);
const many = await Promise.all(Array.from({ length: 8 }, () => call('A', 'POST', `/loans/${L3}/received`, { amount: 600 })));
const d3 = await loanDoc(L3);
check('8 × "paid me back $600" at once on $1,000: only one counts', many.filter((r) => r.ok).length === 1 && d3.paidCents === 60000, `${many.filter((r) => r.ok).length} ok, paid ${d3.paidCents}`);
check('…and none of them crashed the server', many.every((r) => r.status < 500), many.map((r) => r.status).join(','));

const asks = await Promise.all(Array.from({ length: 6 }, () => call('C', 'POST', `/loans/${L3}/paybacks`, { amount: 100 })));
const d3b = await loanDoc(L3);
check('6 paybacks sent at once: only one is waiting', asks.filter((r) => r.ok).length === 1 && d3b.paybacks.filter((p) => p.status === 'waiting').length === 1, `${asks.filter((r) => r.ok).length} ok`);
const wp = d3b.paybacks.find((p) => p.status === 'waiting');
const accepts = await Promise.all(Array.from({ length: 6 }, () => call('A', 'PUT', `/loans/${L3}/paybacks/${wp._id}/accept`)));
const d3c = await loanDoc(L3);
check('accepting the same payback 6 times at once counts it once', accepts.filter((r) => r.ok).length === 1 && d3c.paidCents === 70000, `${accepts.filter((r) => r.ok).length} ok, paid ${d3c.paidCents}`);
const firstPb = d3c.paybacks.find((p) => p.status === 'accepted' && p.amountCents === 60000);
const removes = await Promise.all(Array.from({ length: 5 }, () => call('A', 'DELETE', `/loans/${L3}/paybacks/${firstPb._id}/counted`)));
const d3d = await loanDoc(L3);
check('removing the same payback 5 times at once takes it off once', removes.filter((r) => r.ok).length === 1 && d3d.paidCents === 10000, `${removes.filter((r) => r.ok).length} ok, paid ${d3d.paidCents}`);
const [fg, rc] = await Promise.all([call('A', 'PUT', `/loans/${L3}/forgive`), call('A', 'POST', `/loans/${L3}/received`, { amount: 900 })]);
const d3e = await loanDoc(L3);
check('"forget the rest" and "paid me back" at once: the numbers still add up', d3e.paidCents + d3e.forgivenCents === 100000 || (d3e.status === 'active' && d3e.paidCents <= 100000), `forgive ${fg.status}, received ${rc.status}, paid ${d3e.paidCents}, forgiven ${d3e.forgivenCents}, ${d3e.status}`);

const add4 = await call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 30 });
const both = await Promise.all([call('C', 'PUT', `/loans/${add4.data._id}/confirm`), call('C', 'PUT', `/loans/${add4.data._id}/decline`), call('A', 'DELETE', `/loans/${add4.data._id}`)]);
const d4 = await loanDoc(add4.data._id);
check('confirm, decline and cancel at once: it ends up in one clear state', (d4 === null || ['active', 'declined'].includes(d4.status)) && both.every((r) => r.status < 500), `${d4?.status ?? 'deleted'} · ${both.map((r) => r.status).join(',')}`);

const dupe = await Promise.all(Array.from({ length: 5 }, () => call('A', 'POST', '/loans/add', { borrower: id('C'), amount: 11, clientId: 'c_sec_race' })));
const dupeCount = await db.collection('loans').countDocuments({ lender: P.A._id, clientId: 'c_sec_race' });
check('the same add sent 5 times at once makes one loan', dupeCount === 1, `${dupeCount} loans · ${dupe.map((r) => r.status).join(',')}`);
check('…without a server crash', dupe.every((r) => r.status < 500), dupe.map((r) => r.status).join(','));

/* ---------------- 5. what the answers give away ---------------- */
const listB = await call('B', 'GET', '/loans');
check('no emails in the loans list', !/@example\.com/.test(listB.text));
check("no one's user id but the other person's in the list", !listB.text.includes(id('C')) && !listB.text.includes(id('E')));
const nothere = await call('E', 'PUT', `/loans/${new ObjectId()}/forgive`);
const notyours = await call('E', 'PUT', `/loans/${L}/forgive`);
check("a loan that doesn't exist and someone else's loan get the same answer (no guessing which exist)", nothere.status === notyours.status && nothere.message === notyours.message, `${nothere.status} "${nothere.message}" vs ${notyours.status} "${notyours.message}"`);
check('errors show no server internals (stack, file paths, Mongo)', ![nothere, notyours, many.find((r) => !r.ok)].some((r) => /at \w+ \(|\/src\/|Mongo|E11000/i.test(r?.text ?? '')));

/* ---------------- 6. leaving with a loan open ---------------- */
const lc = await call('B', 'GET', '/user/leave-check');
check('the borrower cannot leave with the loan open', lc.ok && lc.data?.canLeave === false, lc.message ?? JSON.stringify(lc.data)?.slice(0, 120));
const leave = await call('B', 'PUT', '/user/leave-house?confirmBills=true');
check('…and leaving anyway is refused', refused(leave), `${leave.status} ${leave.message}`);
const del = await call('B', 'POST', '/user/delete-account', {});
check('deleting the account with a loan open is refused', !del.ok && (await db.collection('users').countDocuments({ _id: P.B._id })) === 1, `${del.status} ${del.message}`);

/* ---------------- 7. flooding a housemate ---------------- */
// C sends B loan after loan, then lends and cancels over and over: each one is a notification to B
const floodIds = [];
const floodRes = [];
for (let i = 0; i < 6; i++) {
    const r = await call('C', 'POST', '/loans/add', { borrower: id('B'), amount: 3 + i });
    floodRes.push(r);
    if (r.ok) floodIds.push(r.data._id);
}
check('at most 5 unconfirmed loans from one person to another', floodIds.length === 5 && refused(floodRes[5]), floodRes[5]?.message);
const waitingFromC = (await call('B', 'GET', '/loans')).data.borrowed.filter((l) => l.status === 'waiting' && l.other?._id === id('C')).length;
check("…so B's Dashboard never fills up with boxes to confirm", waitingFromC === 5, `${waitingFromC} waiting`);
for (const f of floodIds) await call('C', 'DELETE', `/loans/${f}`);
let cycles = 0;
let stopped = null;
for (let i = 0; i < 20 && !stopped; i++) {
    const r = await call('C', 'POST', '/loans/add', { borrower: id('B'), amount: 4 });
    if (!r.ok) { stopped = r; break; }
    const d = await call('C', 'DELETE', `/loans/${r.data._id}`);
    if (!d.ok) { stopped = { ...d, message: 'cancel refused: ' + d.message }; break; }
    cycles++;
}
check('lending and cancelling over and over is stopped after 20 notifications in 10 minutes', !!stopped && refused(stopped) && /a lot of loan changes/.test(stopped.message ?? ''), `${cycles} full cycles · ${stopped?.message}`);
check('…the refused one made no loan, and every cancel went through', (await db.collection('loans').countDocuments({ lender: P.C._id, borrower: P.B._id, status: 'waiting' })) === 0);
check("…while B can still do their own steps (the limit is per person)", (await call('B', 'GET', '/loans')).ok && (await call('B', 'POST', `/loans/${L}/paybacks`, { amount: 1 })).message !== undefined);

/* ---------------- done ---------------- */
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log('Failed:\n - ' + failures.join('\n - '));
process.exit(fail ? 1 : 0);
