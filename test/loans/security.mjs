// test/loans/security.mjs
//
// TEST ONLY. Tries to misuse loans the way a curious or hostile housemate might, against a LOCAL test
// server on the ozsave-test database:
//   - acting on a loan you're not on (same house, another house, signed out, a forged sign-in), and on a
//     loan someone keeps with a person outside the app
//   - the person who didn't add a loan changing or deleting it, or someone else's payment; a payment from
//     another loan
//   - bad input: odd amounts, NoSQL-style objects, fields the app never sends, broken dates, long notes
//   - doing the same thing many times at once (paying more than is left, deleting a payment twice)
//   - what the answers give away (emails, whether a loan exists)
//   - flooding a housemate with loans or notifications
// Makes its own fake people ("Sec A/B/C/E", sec.*@example.com) and removes them at the end.
//   TEST_API=http://localhost:3005/api node test/loans/security.mjs        (node ... remove  to clean up)
// The server allows 300 requests a minute from one address; this uses about 200 (wait a minute after
// another test).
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
    for (const c of ['costs', 'settlements', 'balances', 'billings']) await db.collection(c).deleteMany({ house: { $in: hids } });
    await db.collection('loans').deleteMany({ $or: [{ owner: { $in: ids } }, { lender: { $in: ids } }, { borrower: { $in: ids } }] });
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
const consistent = (d) => d && d.paidCents <= d.amountCents && d.paidCents === d.paybacks.reduce((s, p) => s + p.amountCents, 0) && (d.status === 'repaid') === (d.paidCents >= d.amountCents);

// A lent B $1,000; B paid $100 back
const add = await call('A', 'POST', '/loans/add', { person: id('B'), amount: 1000, notes: 'Sec loan' });
const L = add.data?._id;
check('setup: A lent B $1,000', add.ok && !!L, add.message);
const bp = await call('B', 'POST', `/loans/${L}/payments`, { amount: 100 });
const PB = bp.data?.paybacks?.[0]?._id;
check('setup: B paid $100 back', bp.ok && !!PB, bp.message);
const mum = await call('A', 'POST', '/loans/add', { name: 'Mum', amount: 200 });
const M = mum.data?._id;
check('setup: A lent Mum $200 (only A sees it)', mum.ok && !!M, mum.message);

/* ---------------- 1. people who aren't on the loan ---------------- */
const fakePb = new ObjectId().toString();
const attacks = (lid, pb) => [
    ['PUT', `/loans/${lid}`, { amount: 1 }], ['DELETE', `/loans/${lid}`], ['POST', `/loans/${lid}/wrong`, { message: 'hi' }],
    ['POST', `/loans/${lid}/payments`, { amount: 1 }], ['PUT', `/loans/${lid}/payments/${pb}`, { amount: 1 }], ['DELETE', `/loans/${lid}/payments/${pb}`],
    ['POST', `/loans/${lid}/received`, { amount: 1 }], ['POST', `/loans/${lid}/paybacks`, { amount: 1 }], ['PUT', `/loans/${lid}/forgive`],
    ['DELETE', `/loans/${lid}/paybacks/${pb}/counted`], ['DELETE', `/loans/${lid}/paybacks/${pb}`],
    ['PUT', `/loans/${lid}/confirm`], ['PUT', `/loans/${lid}/decline`], ['PUT', `/loans/${lid}/paybacks/${pb}/accept`], ['PUT', `/loans/${lid}/paybacks/${pb}/reject`],
];
const before = await snap(L);
const beforeM = await snap(M);
for (const who of ['C', 'E']) {
    for (const [lid, pb, label] of [[L, PB, "A and B's loan"], [M, fakePb, "A's loan with Mum"]]) {
        const bad = [];
        const list = attacks(lid, pb);
        for (const [m, p, b] of list) {
            const r = await call(who, m, p, b);
            if (!refused(r)) bad.push(`${m} ${p} → ${r.status}`);
        }
        check(`${who === 'C' ? 'a housemate not on it (C)' : 'someone in another house (E)'} can do none of the ${list.length} actions on ${label}`, !bad.length, bad.join(', '));
    }
    const list = await call(who, 'GET', '/loans');
    check(`${who} can't see either loan in their list`, list.ok && !list.text.includes(L) && !list.text.includes(M));
}
check('B (on the loan with A) cannot touch or see the Mum loan', refused(await call('B', 'PUT', `/loans/${M}`, { amount: 1 })) && refused(await call('B', 'POST', `/loans/${M}/payments`, { amount: 1 })) && !(await call('B', 'GET', '/loans')).text.includes(M));
check('both loans are exactly as they were after all that', (await snap(L)) === before && (await snap(M)) === beforeM);
check('someone in another house (E) cannot start a loan with A', refused(await call('E', 'POST', '/loans/add', { person: id('A'), amount: 5 })));

// Signed out, or a made-up sign-in
check('signed out: refused (401)', (await raw(null, 'GET', '/loans')).status === 401);
check('signed out: cannot act (401)', (await raw(null, 'DELETE', `/loans/${L}`)).status === 401);
const forged = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0 }, 'not-the-real-secret', { algorithm: 'HS256', expiresIn: '1h' });
check('a sign-in signed with a guessed secret: refused (401)', (await raw(forged, 'DELETE', `/loans/${L}`)).status === 401);
const none = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0 }, '', { algorithm: 'none' });
check('an unsigned sign-in ("alg: none"): refused (401)', (await raw(none, 'DELETE', `/loans/${L}`)).status === 401);
const expired = jwt.sign({ _id: id('A'), name: 'Sec A', email: EMAIL('A'), role: 'user', tv: 0, exp: Math.floor(Date.now() / 1000) - 60 }, env.JWT_ACCESS_SECRET, { algorithm: 'HS256' });
check('an expired sign-in: refused (401)', (await raw(expired, 'GET', '/loans')).status === 401);
check('the loan is still there', !!(await loanDoc(L)));

/* ---------------- 2. the person who didn't add it ---------------- */
check('B (did not add it) cannot change the total', refused(await call('B', 'PUT', `/loans/${L}`, { amount: 100 })));
check('…nor lower it to what was paid with "Forget the rest"', refused(await call('B', 'PUT', `/loans/${L}/forgive`)));
check('…nor delete it', refused(await call('B', 'DELETE', `/loans/${L}`)));
const aPay = await call('A', 'POST', `/loans/${L}/payments`, { amount: 50 });
const APB = aPay.data?.paybacks?.find((p) => p.byMe)?._id;
check("B cannot change or delete A's payment", refused(await call('B', 'PUT', `/loans/${L}/payments/${APB}`, { amount: 1 })) && refused(await call('B', 'DELETE', `/loans/${L}/payments/${APB}`)));
check("…nor through the old routes", refused(await call('B', 'DELETE', `/loans/${L}/paybacks/${APB}`)) && refused(await call('B', 'DELETE', `/loans/${L}/paybacks/${APB}/counted`)));
const L2 = (await call('A', 'POST', '/loans/add', { person: id('C'), amount: 500 })).data?._id;
check("B's payment can't be changed through A and C's loan (by A or C)", refused(await call('A', 'PUT', `/loans/${L2}/payments/${PB}`, { amount: 1 })) && refused(await call('C', 'DELETE', `/loans/${L2}/payments/${PB}`)));
check("B's payment is untouched", (await loanDoc(L)).paybacks.find((p) => String(p._id) === PB)?.amountCents === 10000);
check('confirm and accept are gone for everyone (nothing to confirm now)', refused(await call('B', 'PUT', `/loans/${L}/confirm`)) && refused(await call('A', 'PUT', `/loans/${L}/paybacks/${PB}/accept`)));

/* ---------------- 3. bad input ---------------- */
// "100" and true are turned into numbers by the server (every route does this) and then still have to pass
// the $0.01–$1,000,000 limits, so they're not listed here.
const badAmounts = [-50, 0, 0.001, 'abc', '-5', '1e9', null, 1e309, 1000000.01, { $gt: 0 }, [100], [], {}];
let allBad = true;
const leaked = [];
for (const amount of badAmounts) {
    const r = await raw(P.A.token, 'POST', '/loans/add', null, `{"person":"${id('C')}","amount":${JSON.stringify(amount) ?? 'null'}}`);
    if (!refused(r)) { allBad = false; leaked.push(`${JSON.stringify(amount)} → ${r.status}`); }
}
check(`odd amounts are all refused (${badAmounts.length} kinds: negative, 0, $0.001, text, huge, objects, lists…)`, allBad, leaked.join(', '));
let payBad = true;
for (const amount of [-1, 0, 0.001, 'abc', { $gt: 0 }, [5]]) {
    if (!refused(await call('B', 'POST', `/loans/${L}/payments`, { amount }))) payBad = false;
    if (!refused(await call('B', 'PUT', `/loans/${L}/payments/${PB}`, { amount }))) payBad = false;
}
check('odd payment amounts are refused, adding or changing', payBad);
check('a NoSQL-style object as the person is refused', refused(await call('A', 'POST', '/loans/add', { person: { $ne: null }, amount: 5 })));
check('a NoSQL-style object as the name is refused', refused(await call('A', 'POST', '/loans/add', { name: { $gt: '' }, amount: 5 })));
check('a NoSQL-style object in the loan id is refused', refused(await raw(P.A.token, 'DELETE', `/loans/${encodeURIComponent('{"$gt":""}')}`)));
check('a NoSQL-style object in the payment id is refused', refused(await raw(P.A.token, 'DELETE', `/loans/${L}/payments/${encodeURIComponent('{"$ne":null}')}`)));

// Fields the app never sends: ignored, not saved
const sneaky = await call('A', 'POST', '/loans/add', { person: id('C'), borrower: id('E'), amount: 20, status: 'repaid', paidCents: 2000, owner: id('C'), lender: id('C'), otherName: 'X', house: String(other), forgivenCents: 5, remindedAt: '2020-01-01', paybacks: [{ amountCents: 2000 }] });
const sd = sneaky.data?._id ? await loanDoc(sneaky.data._id) : null;
check('extra fields (status, paidCents, owner, lender, paybacks…) are ignored', sneaky.ok && sd?.status === 'active' && sd?.paidCents === 0 && String(sd?.owner) === id('A') && String(sd?.lender) === id('A') && String(sd?.borrower) === id('C') && sd?.otherName === null && !sd?.forgivenCents && !sd?.house && sd?.paybacks?.length === 0, sneaky.message);
if (sneaky.data?._id) {
    const ed = await call('A', 'PUT', `/loans/${sneaky.data._id}`, { amount: 25, status: 'repaid', paidCents: 2500, borrower: id('E'), owner: id('C'), lender: id('E') });
    const ed2 = await loanDoc(sneaky.data._id);
    check('…also when changing a loan (status, paidCents, owner, borrower ignored)', ed.ok && ed2.status === 'active' && ed2.paidCents === 0 && ed2.amountCents === 2500 && String(ed2.borrower) === id('C') && String(ed2.owner) === id('A'), ed.message);
}
const sp = await call('B', 'POST', `/loans/${L}/payments`, { amount: 5, addedBy: id('A'), status: 'waiting', _id: APB });
const spd = (await loanDoc(L)).paybacks.find((p) => p.amountCents === 500);
check('…and when adding a payment (addedBy, status, _id ignored)', sp.ok && String(spd?.addedBy) === id('B') && spd?.status === 'accepted' && String(spd?._id) !== APB, sp.message);

const badDates = ['2027-13-45', '2027-02-30', '27-01-01', '2027-1-1', '2020-01-01', '9999-12-31', "2027-01-01'; drop", { $gt: '' }];
let datesBad = true;
const okDates = [];
for (const dueDate of badDates) {
    const r = await call('A', 'POST', '/loans/add', { person: id('C'), amount: 5, dueDate });
    if (!refused(r)) { datesBad = false; okDates.push(`${JSON.stringify(dueDate)} → ${r.status}`); }
}
check(`broken or out-of-range pay-back-by dates are refused (${badDates.length} kinds)`, datesBad, okDates.join(', '));
let pdBad = true;
for (const date of ['2027-13-45', '2099-01-01', '1990-01-01', 'yesterday', { $gt: '' }]) if (!refused(await call('B', 'POST', `/loans/${L}/payments`, { amount: 1, date }))) pdBad = false;
check('broken, future or very old payment dates are refused', pdBad);
check('a 201-letter note is refused', refused(await call('A', 'POST', '/loans/add', { person: id('C'), amount: 5, notes: 'x'.repeat(201) })));
check('a 201-letter "it\'s wrong" message is refused', refused(await call('B', 'POST', `/loans/${L}/wrong`, { message: 'x'.repeat(201) })));
const html = '<script>alert(1)</script><img src=x onerror=alert(1)>';
const h = await call('A', 'POST', '/loans/add', { name: html.slice(0, 50), amount: 5, notes: html });
check('a note and a name with HTML are kept as plain text (the app never runs them)', h.ok && h.data?.note === html && h.data?.other?.name === html.slice(0, 50));
check('a badly formed JSON body is refused cleanly', refused(await raw(P.A.token, 'POST', '/loans/add', null, '{"person":')));
const longClient = await call('A', 'POST', '/loans/add', { name: 'Kim', amount: 5, clientId: 'a'.repeat(65) });
const weirdClient = await call('A', 'POST', '/loans/add', { name: 'Kim', amount: 5, clientId: '../$where' });
check('a too-long or odd clientId is refused', refused(longClient) && refused(weirdClient));

// Someone else's clientId gives them nothing
const tagA = await call('A', 'POST', '/loans/add', { person: id('C'), amount: 7, clientId: 'c_sec_shared' });
const tagC = await call('C', 'POST', '/loans/add', { person: id('A'), amount: 9, clientId: 'c_sec_shared' });
check("using another person's clientId makes your own loan, it doesn't hand you theirs", tagA.ok && tagC.ok && tagA.data?._id !== tagC.data?._id && tagC.data?.role === 'lender' && tagC.data?.amount === 9 && tagC.data?.mine === true);

/* ---------------- 4. many at once ---------------- */
const L3 = (await call('A', 'POST', '/loans/add', { person: id('B'), amount: 1000 })).data?._id;
const many = await Promise.all(Array.from({ length: 8 }, () => call('B', 'POST', `/loans/${L3}/payments`, { amount: 600 })));
const d3 = await loanDoc(L3);
check('8 × "I paid $600" at once on $1,000: only one counts', many.filter((r) => r.ok).length === 1 && d3.paidCents === 60000 && consistent(d3), `${many.filter((r) => r.ok).length} ok, paid ${d3.paidCents}`);
check('…and none of them crashed the server', many.every((r) => r.status < 500), many.map((r) => r.status).join(','));
const pb3 = d3.paybacks[0]._id;
const edits = await Promise.all([200, 900, 300, 400, 950, 100].map((amount) => call('B', 'PUT', `/loans/${L3}/payments/${pb3}`, { amount })));
const d3b = await loanDoc(L3);
check('changing one payment 6 ways at once: it ends up one of them, and the numbers add up', consistent(d3b) && [20000, 90000, 30000, 40000, 95000, 10000].includes(d3b.paidCents) && edits.every((r) => r.status < 500), `paid ${d3b.paidCents} · ${edits.map((r) => r.status).join(',')}`);
const removes = await Promise.all(Array.from({ length: 5 }, () => call('A', 'DELETE', `/loans/${L3}/payments/${pb3}`)));
const d3c = await loanDoc(L3);
check('deleting the same payment 5 times at once takes it off once', removes.filter((r) => r.ok).length === 1 && d3c.paidCents === 0 && d3c.paybacks.length === 0, `${removes.filter((r) => r.ok).length} ok, paid ${d3c.paidCents}`);
const [tot, pay] = await Promise.all([call('A', 'PUT', `/loans/${L3}`, { amount: 300 }), call('B', 'POST', `/loans/${L3}/payments`, { amount: 800 })]);
const d3d = await loanDoc(L3);
check('lowering the total and paying at once: never more paid than the total', consistent(d3d) && tot.status < 500 && pay.status < 500, `total ${tot.status}, pay ${pay.status} → ${d3d.amountCents}/${d3d.paidCents} ${d3d.status}`);
const [gone, late] = await Promise.all([call('A', 'DELETE', `/loans/${L3}`), call('B', 'POST', `/loans/${L3}/payments`, { amount: 1 })]);
const d3e = await loanDoc(L3);
check('deleting the loan while a payment comes in: the loan is gone, nothing crashed', gone.ok && d3e === null && late.status < 500, `${gone.status}, ${late.status}`);

const dupe = await Promise.all(Array.from({ length: 5 }, () => call('C', 'POST', '/loans/add', { person: id('A'), amount: 11, clientId: 'c_sec_race' })));
const dupeCount = await db.collection('loans').countDocuments({ owner: P.C._id, clientId: 'c_sec_race' });
check('the same add sent 5 times at once makes one loan', dupeCount === 1, `${dupeCount} loans · ${dupe.map((r) => r.status).join(',')}`);
check('…without a server crash', dupe.every((r) => r.status < 500), dupe.map((r) => r.status).join(','));

/* ---------------- 5. what the answers give away ---------------- */
const listB = await call('B', 'GET', '/loans');
check('no emails in the loans list', !/@example\.com/.test(listB.text));
check("no one's user id but the other person's in the list", !listB.text.includes(id('C')) && !listB.text.includes(id('E')));
const nothere = await call('E', 'DELETE', `/loans/${new ObjectId()}`);
const notyours = await call('E', 'DELETE', `/loans/${L}`);
check("a loan that doesn't exist and someone else's loan get the same answer (no guessing which exist)", nothere.status === notyours.status && nothere.message === notyours.message, `${nothere.status} "${nothere.message}" vs ${notyours.status} "${notyours.message}"`);
check('errors show no server internals (stack, file paths, Mongo)', ![nothere, notyours, many.find((r) => !r.ok), edits.find((r) => !r.ok)].some((r) => /at \w+ \(|\/src\/|Mongo|E11000/i.test(r?.text ?? '')));

/* ---------------- 6. flooding a housemate ---------------- */
// C lends B money and deletes it, over and over: each one is a notification to B
let stopped = null;
let cycles = 0;
let deletesOk = true;
for (let i = 0; i < 15 && !stopped; i++) {
    const r = await call('C', 'POST', '/loans/add', { person: id('B'), amount: 1 });
    if (!r.ok) { stopped = r; break; }
    const d = await call('C', 'DELETE', `/loans/${r.data._id}`);
    if (!d.ok) deletesOk = false;
    cycles++;
}
check('adding and deleting over and over is stopped after 20 notifications in 10 minutes', !!stopped && refused(stopped) && /a lot of loan changes/.test(stopped.message ?? ''), `${cycles} full cycles · ${stopped?.message}`);
check('…the refused one made no loan, and every delete went through', deletesOk && (await db.collection('loans').countDocuments({ owner: P.C._id, borrower: P.B._id })) === 0);
const spam = await call('C', 'POST', `/loans/${tagA.data?._id}/wrong`, { message: 'spam' });
check('…"it\'s wrong" messages are stopped too', refused(spam) && /a lot of loan changes/.test(spam.message ?? ''), spam.message);
check('…but C can still delete a loan they added', (await call('C', 'DELETE', `/loans/${tagC.data?._id}`)).ok);
check('…while B can still do their own steps (the limit is per person)', (await call('B', 'POST', `/loans/${L}/payments`, { amount: 1 })).ok);

/* ---------------- done ---------------- */
await removeAll();
await client.close();
console.log(`\n${pass} passed, ${fail} failed`);
if (failures.length) console.log('Failed:\n - ' + failures.join('\n - '));
process.exit(fail ? 1 : 0);
