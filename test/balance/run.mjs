// Balance model tests: who owes whom after costs, edits, deletes, payments, leaving and bills.
//   yarn start:test                                   (server under test: port 3001, ozsave-test)
//   node test/balance/run.mjs                         run everything (about a minute)
//   node test/balance/run.mjs remove                  remove the fake house and its people
// Uses its own fake house of four (bal.a…d@example.com, "Balance Test House"), rebuilt at the start.
// Every check compares the stored balances with an independent sum of the costs and accepted payments.
// Never run against production: it refuses any database but ozsave-test.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { execFileSync } from 'child_process';
import { makeTestLogin } from '../_login.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');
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
const EMAIL = (n) => `bal.${n.toLowerCase()}@example.com`;
const TODAY = new Date().toISOString().slice(0, 10);

/* ------------------------------ setup ------------------------------ */
async function removeAll() {
    const users = await db.collection('users').find({ email: { $in: NAMES.map(EMAIL) } }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ name: 'Balance Test House' }).toArray();
    const hids = houses.map((h) => h._id);
    for (const c of ['costs', 'settlements', 'balances', 'billings']) {
        await db.collection(c).deleteMany({ $or: [{ house: { $in: hids } }, { paidBy: { $in: ids } }, { fromUser: { $in: ids } }] });
    }
    await db.collection('notifications').deleteMany({ user: { $in: ids } }).catch(() => {});
    await db.collection('houses').deleteMany({ _id: { $in: hids } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
}
if (process.argv[2] === 'remove') { await removeAll(); await client.close(); console.log('removed'); process.exit(0); }

await removeAll();
const template = await db.collection('users').findOne({ email: 'ava.tester@example.com' });
const houseId = new ObjectId();
const P = {}; // name -> { _id, token }
for (const n of NAMES) {
    const { _id, email, name, house, houseInvitations, pushTokens, role, ...rest } = template;
    const r = await db.collection('users').insertOne({
        ...rest, name: `${n} Balance`, email: EMAIL(n), house: houseId, role: n === 'A' ? 'admin' : 'user',
        houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, createdAt: new Date(), updatedAt: new Date(),
    });
    P[n] = { _id: r.insertedId, token: (await testLogin(EMAIL(n))).data.accessToken };
}
await db.collection('houses').insertOne({
    _id: houseId, name: 'Balance Test House', admin: P.A._id, members: NAMES.map((n) => P[n]._id),
    memberInvitations: [], code: 'BAL' + Math.random().toString(36).slice(2, 8).toUpperCase(), createdAt: new Date(), updatedAt: new Date(),
});
const id = (n) => String(P[n]._id);
const nameOf = (oid) => NAMES.find((n) => id(n) === String(oid)) ?? '?';

async function call(who, method, path, body) {
    const r = await fetch(API + path, { method, headers: { Authorization: 'Bearer ' + P[who].token, 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    const j = await r.json().catch(() => ({}));
    return { status: r.status, data: j.data, message: Array.isArray(j.message) ? j.message.join('; ') : j.message };
}
const addCost = async (who, amount, paidBy, sharedBy, name = 'Bal test') => {
    const r = await call(who, 'POST', '/cost/add', { categorized: false, costs: [{ name, amount, category: 'groceries', date: TODAY, paidBy: id(paidBy), sharedBy: sharedBy.map(id) }] });
    const c = await db.collection('costs').find({ house: houseId }).sort({ _id: -1 }).limit(1).next();
    return { ...r, cost: c };
};

/* ------------------------------ checking ------------------------------ */
let pass = 0, fail = 0;
const failures = [];
const check = (what, ok, detail = '') => {
    ok ? pass++ : (fail++, failures.push(what));
    console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${detail ? '  · ' + detail : ''}`);
};

// What everyone's position should be, worked out on its own from the costs and accepted payments
function split(total, n) { const base = Math.floor(total / n); const s = Array(n).fill(base); for (let i = 0; i < total - base * n; i++) s[i]++; return s; }
async function expectedNets() {
    const net = Object.fromEntries(NAMES.map((n) => [id(n), 0]));
    const costs = await db.collection('costs').find({ house: houseId }).toArray();
    for (const c of costs) {
        const shares = split(c.amountCents, c.sharedBy.length);
        c.sharedBy.forEach((u, i) => {
            if (String(u) === String(c.paidBy)) return;
            net[String(u)] = (net[String(u)] ?? 0) - shares[i];
            net[String(c.paidBy)] = (net[String(c.paidBy)] ?? 0) + shares[i];
        });
    }
    const pays = await db.collection('settlements').find({ house: houseId, $or: [{ status: 'accepted' }, { status: { $exists: false } }] }).toArray();
    for (const s of pays) {
        net[String(s.fromUser)] += s.amountCents;
        net[String(s.toUser)] -= s.amountCents;
    }
    return net;
}
async function balanceRows() { return db.collection('balances').find({ house: houseId }).toArray(); }
async function netsFromBalances() {
    const net = Object.fromEntries(NAMES.map((n) => [id(n), 0]));
    for (const b of await balanceRows()) { net[String(b.from)] -= b.amountCents; net[String(b.to)] += b.amountCents; }
    return net;
}
const fmt = (net) => NAMES.map((n) => `${n}${net[id(n)] >= 0 ? '+' : ''}${(net[id(n)] / 100).toFixed(2)}`).join(' ');
async function invariants(label) {
    const [exp, got, rows] = [await expectedNets(), await netsFromBalances(), await balanceRows()];
    const same = NAMES.every((n) => exp[id(n)] === got[id(n)]);
    const pairs = new Set(rows.map((r) => `${r.from}>${r.to}`));
    const bothWays = rows.some((r) => pairs.has(`${r.to}>${r.from}`));
    const bad = rows.some((r) => !Number.isInteger(r.amountCents) || r.amountCents <= 0 || String(r.from) === String(r.to));
    const sum = Object.values(got).reduce((a, b) => a + b, 0);
    const nonZero = NAMES.filter((n) => got[id(n)] !== 0).length;
    const ok = same && !bothWays && !bad && sum === 0 && rows.length <= Math.max(0, nonZero - 1);
    check(`${label}: balances match the costs and payments`, ok, same ? fmt(got) : `expected ${fmt(exp)} got ${fmt(got)}`);
    return got;
}
const owes = async (from, to) => (await db.collection('balances').findOne({ house: houseId, from: P[from]._id, to: P[to]._id }))?.amountCents ?? 0;
const plan = async () => (await balanceRows()).map((r) => `${nameOf(r.from)}→${nameOf(r.to)} $${(r.amountCents / 100).toFixed(2)}`).sort().join(', ') || 'nobody owes anyone';
async function reset() {
    await db.collection('costs').deleteMany({ house: houseId });
    await db.collection('settlements').deleteMany({ house: houseId });
    await db.collection('balances').deleteMany({ house: houseId });
    await db.collection('billings').deleteMany({ house: houseId });
}

/* ------------------------------ scenarios ------------------------------ */
try {
    console.log('\n— Splitting —');
    await addCost('A', 30, 'A', ['A', 'B', 'C']);
    await invariants('A pays $30 for A, B, C');
    check('B and C each owe A $10', (await owes('B', 'A')) === 1000 && (await owes('C', 'A')) === 1000, await plan());

    await reset();
    await addCost('A', 10, 'A', ['A', 'B', 'C']);
    await invariants('$10 three ways (a cent left over)');
    check('the left-over cent stays with A, who paid and is first: B and C owe $3.33 each', (await owes('B', 'A')) === 333 && (await owes('C', 'A')) === 333, await plan());
    await reset();
    await addCost('A', 10, 'A', ['B', 'C', 'A']);
    await invariants('$10 three ways, A listed last');
    const firstListed = await owes('B', 'A');
    check('same cost with A listed last: B now owes $3.34 (who absorbs the cent depends on list order)', firstListed === 334, await plan());

    await reset();
    await addCost('A', 0.01, 'A', ['A', 'B', 'C', 'D']);
    await invariants('one cent four ways');
    check('one cent four ways: nobody owes anything (A keeps the cent)', (await balanceRows()).length === 0, await plan());

    await reset();
    await addCost('A', 20, 'A', ['B', 'C']);
    await invariants('A pays $20 for B and C only (not on it herself)');
    check('B and C owe A $10 each', (await owes('B', 'A')) === 1000 && (await owes('C', 'A')) === 1000);

    await reset();
    await addCost('A', 999999.99, 'A', ['A', 'B', 'C']);
    await invariants('a very large cost ($999,999.99)');

    await reset();
    const r1 = await addCost('A', 10.005, 'A', ['A', 'B']);
    await invariants('$10.005 (three decimals)');
    check('$10.005 is stored as whole cents', r1.status < 300 ? Number.isInteger(r1.cost.amountCents) : true, `${r1.status} ${r1.cost?.amountCents}`);

    console.log('\n— Cycles and chains —');
    await reset();
    await addCost('A', 10, 'A', ['B']);
    await addCost('B', 10, 'B', ['C']);
    await addCost('C', 10, 'C', ['A']);
    await invariants('A pays for B, B for C, C for A ($10 each)');
    check('a full circle cancels out: nobody owes anyone', (await balanceRows()).length === 0, await plan());

    await reset();
    await addCost('A', 20, 'A', ['B']);
    await addCost('B', 20, 'B', ['C']);
    await invariants('A pays $20 for B, then B pays $20 for C');
    check('the chain is shortened: C owes A $20, B is out of it', (await owes('C', 'A')) === 2000 && (await balanceRows()).length === 1, await plan());

    await reset();
    await addCost('A', 40, 'A', ['A', 'B', 'C', 'D']);
    await addCost('B', 20, 'B', ['A', 'B']);
    await addCost('C', 12, 'C', ['B', 'C', 'D']);
    await addCost('D', 7.5, 'D', ['A', 'D']);
    await invariants('four people, mixed costs');

    console.log('\n— Editing and deleting —');
    await reset();
    const e = await addCost('A', 30, 'A', ['A', 'B', 'C']);
    let r = await call('A', 'PUT', `/cost/edit/${e.cost._id}`, { amount: 45 });
    await invariants(`edit amount $30 → $45 (${r.status})`);
    r = await call('A', 'PUT', `/cost/edit/${e.cost._id}`, { paidBy: id('B') });
    await invariants(`edit who paid A → B (${r.status})`);
    r = await call('A', 'PUT', `/cost/edit/${e.cost._id}`, { sharedBy: [id('A'), id('B'), id('D')] });
    await invariants(`edit split: C off, D on (${r.status})`);
    r = await call('A', 'PUT', `/cost/edit/${e.cost._id}`, { sharedBy: [id('D'), id('A'), id('B')] });
    await invariants(`edit split: same people, new order (${r.status})`);
    r = await call('B', 'PUT', `/cost/edit/${e.cost._id}`, { paidBy: id('B'), sharedBy: [id('B')] });
    await invariants(`edit to B's own cost (${r.status})`);
    check('a cost only for its payer leaves the house', (await db.collection('costs').findOne({ _id: e.cost._id }))?.house === null);
    r = await call('B', 'PUT', `/cost/edit/${e.cost._id}`, { sharedBy: [id('B'), id('C')] });
    await invariants(`edit own cost back to shared with C (${r.status})`);
    r = await call('B', 'DELETE', `/cost/delete/${e.cost._id}`);
    await invariants(`delete it (${r.status})`);
    check('after deleting, nobody owes anyone', (await balanceRows()).length === 0, await plan());
    r = await call('D', 'PUT', `/cost/edit/${(await addCost('A', 5, 'A', ['A', 'B'])).cost._id}`, { amount: 500 });
    check('D (not on a cost) cannot change it', r.status >= 400, `${r.status} ${r.message ?? ''}`);
    await invariants('after the refused edit');

    console.log('\n— Bad input —');
    await reset();
    r = await addCost('A', 10, 'A', ['B', 'B']);
    const dupRows = await balanceRows();
    check('a split listing B twice is refused', r.status === 400, `${r.status}; B now owes A $${((await owes('B', 'A')) / 100).toFixed(2)} for a $10 cost shown as $5 each`);
    await invariants('after the duplicate split');
    await reset();
    r = await addCost('A', 10, 'A', ['A', 'A', 'B']);
    check('a split listing A twice is refused', r.status === 400, `${r.status}; B owes A $${((await owes('B', 'A')) / 100).toFixed(2)} (fair share would be $5)`);
    await reset();
    r = await call('A', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Bal test', amount: 0, category: 'groceries', paidBy: id('A'), sharedBy: [id('B')] }] });
    check('a $0 cost is refused', r.status === 400, `${r.status}`);
    r = await call('A', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Bal test', amount: -5, category: 'groceries', paidBy: id('A'), sharedBy: [id('B')] }] });
    check('a negative cost is refused', r.status === 400, `${r.status}`);
    r = await call('A', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Bal test', amount: 1e300, category: 'groceries', paidBy: id('A'), sharedBy: [id('B')] }] });
    check('an absurd amount (1e300) is refused', r.status === 400, `${r.status}`);
    await reset();
    r = await call('A', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Bal test', amount: 10, category: 'groceries', paidBy: id('A'), sharedBy: [String(template._id)] }] });
    check('sharing with someone outside the house is refused', r.status >= 400, `${r.status}`);
    r = await call('B', 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Bal test', amount: 10, category: 'groceries', paidBy: String(template._id), sharedBy: [id('B')] }] });
    check('saying someone outside the house paid is refused', r.status >= 400, `${r.status}`);

    console.log('\n— Paying back —');
    await reset();
    await addCost('A', 30, 'A', ['A', 'B', 'C']); // B owes A $10, C owes A $10
    r = await call('B', 'POST', '/settlement/add', { amount: 4, payTo: id('A') });
    const req = r.data?._id;
    await invariants(`B sends A $4 (${r.status}), not accepted yet`);
    check('a request alone changes nothing: B still owes $10', (await owes('B', 'A')) === 1000);
    r = await call('B', 'POST', '/settlement/add', { amount: 1, payTo: id('A') });
    check('a second request to the same person is refused', r.status >= 400, r.message);
    r = await call('B', 'PUT', `/settlement/${req}/accept`);
    check('B cannot accept their own payment', r.status >= 400, `${r.status}`);
    r = await call('A', 'PUT', `/settlement/${req}/accept`);
    await invariants(`A accepts (${r.status})`);
    check('B now owes $6', (await owes('B', 'A')) === 600);
    r = await call('A', 'PUT', `/settlement/${req}/accept`);
    check('accepting twice is refused', r.status >= 400, `${r.status}`);
    r = await call('B', 'POST', '/settlement/add', { amount: 7, payTo: id('A') });
    check('paying more than owed ($7 of $6) is refused', r.status >= 400, r.message);
    r = await call('B', 'POST', '/settlement/add', { amount: 5, payTo: id('C') });
    check('paying someone you owe nothing is refused', r.status >= 400, r.message);
    r = await call('B', 'POST', '/settlement/add', { amount: 6, payTo: id('A') });
    const req2 = r.data?._id;
    r = await call('A', 'PUT', `/settlement/${req2}/reject`);
    await invariants(`A rejects B's $6 (${r.status})`);
    r = await call('B', 'PUT', `/settlement/edit/${req2}`, { amount: 5 });
    check('B changes the rejected one to $5 and resends', r.status < 300, `${r.status}`);
    r = await call('A', 'PUT', `/settlement/${req2}/accept`);
    await invariants(`A accepts $5 (${r.status})`);
    check('B now owes $1', (await owes('B', 'A')) === 100);
    r = await call('B', 'DELETE', `/settlement/delete/${req}`);
    await invariants(`B deletes the first, confirmed $4 payment (${r.status})`);
    check('B owes $5 again', (await owes('B', 'A')) === 500);
    r = await call('A', 'DELETE', `/settlement/delete/${req2}`);
    check('A (who was paid) cannot delete B\'s payment', r.status >= 400, `${r.status}`);

    // A request made, then the amount owed drops before it's accepted
    await reset();
    const c1 = await addCost('A', 30, 'A', ['A', 'B', 'C']);
    r = await call('B', 'POST', '/settlement/add', { amount: 10, payTo: id('A') });
    const req3 = r.data?._id;
    await call('A', 'PUT', `/cost/edit/${c1.cost._id}`, { amount: 15 }); // B now owes $5
    r = await call('A', 'PUT', `/settlement/${req3}/accept`);
    check('a $10 request can\'t be accepted after B\'s share drops to $5', r.status >= 400, r.message);
    await invariants('after the refused accept');
    check('the refused accept left the request waiting (not half-accepted)', (await db.collection('settlements').findOne({ _id: new ObjectId(req3) }))?.status === 'pending');

    console.log('\n— Who pays whom stays put —');
    // A is owed $20 and B $10; C and D owe $15 each. Then an unrelated cost between B and D.
    await reset();
    await addCost('A', 20, 'A', ['C']);
    await addCost('A', 20, 'A', ['A', 'D']);  // D owes A 10
    await addCost('B', 10, 'B', ['D']);       // D owes B 10 → D -20? adjust below
    await addCost('B', 5, 'B', ['C']);
    const before = await plan();
    await invariants('A +$30, B +$15, C −$25, D −$20');
    // C asks to pay whoever the plan says C owes
    const cRow = await db.collection('balances').findOne({ house: houseId, from: P.C._id });
    const cTo = nameOf(cRow?.to);
    r = await call('C', 'POST', '/settlement/add', { amount: cRow.amountCents / 100, payTo: id(cTo) });
    const reqC = r.data?._id;
    // something unrelated: D pays a small cost for B
    await addCost('D', 1, 'D', ['B']);
    const after = await plan();
    await invariants('after D pays $1 for B');
    check('an unrelated $1 cost between B and D does not change who C pays', before.split(', ').filter((x) => x.startsWith('C→')).join() === after.split(', ').filter((x) => x.startsWith('C→')).join(), `before: ${before} | after: ${after}`);
    r = await call(cTo, 'PUT', `/settlement/${reqC}/accept`);
    check(`C's waiting payment to ${cTo} can still be accepted`, r.status < 300, `${r.status} ${r.message ?? ''}`);
    await invariants('after that accept (or refusal)');

    console.log('\n— Many people paying at once —');
    await reset();
    const burst = await Promise.all(Array.from({ length: 12 }, (_, i) => addCost(NAMES[i % 4], 3 + i, NAMES[i % 4], ['A', 'B', 'C', 'D'], 'Bal burst')));
    const okCount = burst.filter((x) => x.status < 300).length;
    check('12 costs added at the same moment all save', okCount === 12, `${okCount}/12 saved; refused: ${[...new Set(burst.filter((x) => x.status >= 300).map((x) => `${x.status} ${x.message}`))].join(' | ')}`);
    await invariants('after the burst');

    console.log('\n— Random mix (300 steps) —');
    await reset();
    let seed = 11;
    const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
    const pick = (a) => a[Math.floor(rnd() * a.length)];
    let broken = 0;
    for (let step = 0; step < 300; step++) {
        const roll = rnd();
        const who = pick(NAMES);
        const costs = await db.collection('costs').find({ house: houseId }).toArray();
        if (roll < 0.45 || !costs.length) {
            const people = NAMES.filter(() => rnd() < 0.6);
            if (!people.length) people.push(pick(NAMES));
            await addCost(who, Math.round(rnd() * 20000) / 100 + 0.01, pick(NAMES), people.sort(() => rnd() - 0.5));
        } else if (roll < 0.65) {
            const c = pick(costs);
            const body = rnd() < 0.5 ? { amount: Math.round(rnd() * 9000) / 100 + 0.01 } : { sharedBy: NAMES.filter(() => rnd() < 0.6).map(id) };
            if (body.sharedBy && !body.sharedBy.length) body.sharedBy = [id(who)];
            await call(nameOf(c.paidBy), 'PUT', `/cost/edit/${c._id}`, body);
        } else if (roll < 0.75) {
            const c = pick(costs);
            await call(nameOf(c.paidBy), 'DELETE', `/cost/delete/${c._id}`);
        } else {
            const row = pick(await balanceRows());
            if (row) {
                const from = nameOf(row.from), to = nameOf(row.to);
                const amt = Math.max(1, Math.floor(rnd() * row.amountCents)) / 100;
                const s = await call(from, 'POST', '/settlement/add', { amount: amt, payTo: id(to) });
                if (s.data?._id) {
                    if (rnd() < 0.8) await call(to, 'PUT', `/settlement/${s.data._id}/accept`);
                    else await call(from, 'DELETE', `/settlement/delete/${s.data._id}`);
                }
            }
        }
        const [exp, got] = [await expectedNets(), await netsFromBalances()];
        if (!NAMES.every((n) => exp[id(n)] === got[id(n)])) { broken++; if (broken <= 3) console.log(`  step ${step}: expected ${fmt(exp)} got ${fmt(got)}`); }
    }
    check('300 random adds, edits, deletes and payments never drift', broken === 0, `${broken} steps drifted`);
    await invariants('after the random mix');

    console.log('\n— Leaving, and a paused bill —');
    await reset();
    // A pays a monthly bill split with A and D. It's paused. D settles up and leaves. The bill is resumed.
    r = await call('A', 'POST', '/billing/add', { name: 'Bal internet', amount: 80, category: 'utilities', frequency: 'monthly', startDate: TODAY + 'T00:00:00.000Z', paidBy: id('A'), sharedBy: [id('A'), id('D')] });
    const bill = await db.collection('billings').findOne({ house: houseId, name: 'Bal internet' });
    check('bill added', !!bill, `${r.status} ${r.message ?? ''}`);
    // the first charge may happen at once; settle whatever D owes first
    await db.collection('costs').deleteMany({ house: houseId });
    await db.collection('balances').deleteMany({ house: houseId });
    r = await call('A', 'PUT', `/billing/edit/${bill._id}`, { isActive: false });
    check('bill paused', r.status < 300, `${r.status}`);
    r = await call('D', 'PUT', '/user/leave-house');
    check('D, owing nothing, leaves the house', r.status < 300, `${r.status} ${r.message ?? ''}`);
    r = await call('A', 'PUT', `/billing/edit/${bill._id}`, { isActive: true });
    const resumed = await db.collection('billings').findOne({ _id: bill._id });
    check('resuming the bill does not keep charging D, who has left', r.status >= 400 || !resumed.sharedBy.some((u) => String(u) === id('D')), `${r.status}; bill now split with ${resumed.sharedBy.map(nameOf).join(', ')}`);

    // run the bill job for just this bill, through the server's own code
    await db.collection('billings').updateOne({ _id: bill._id }, { $set: { nextRunAt: new Date(), lastRunAt: null } });
    try {
        execFileSync('node', [path.join(HERE, 'run-bill.cjs'), String(bill._id)], { stdio: 'pipe', cwd: ROOT, timeout: 120000 });
    } catch (err) { console.log('  bill job:', String(err.stderr || err.message).split('\n').slice(-3).join(' ')); }
    const dOwes = await owes('D', 'A');
    check('after the bill runs, D (gone) owes nobody', dOwes === 0, `D owes A $${(dOwes / 100).toFixed(2)} in a house D has left`);
    await invariants('after the bill ran');

    // A bill from before this fix that still lists D (as old data might): the job takes D off and charges the rest
    await db.collection('billings').updateOne({ _id: bill._id }, { $set: { house: houseId, sharedBy: [P.A._id, P.D._id, P.C._id], nextRunAt: new Date(), lastRunAt: null, isActive: true } });
    try { execFileSync('node', [path.join(HERE, 'run-bill.cjs'), String(bill._id)], { stdio: 'pipe', cwd: ROOT, timeout: 120000 }); } catch (err) { console.log('  bill job:', String(err.stderr || err.message).split('\n').slice(-3).join(' ')); }
    const after2 = await db.collection('billings').findOne({ _id: bill._id });
    check('an old bill still listing D: D is taken off and C owes A half', (await owes('D', 'A')) === 0 && (await owes('C', 'A')) === 4000 && !after2.sharedBy.some((u) => String(u) === id('D')), `C owes A $${((await owes('C', 'A')) / 100).toFixed(2)}; bill split with ${after2.sharedBy.map(nameOf).join(', ')}`);
    await invariants('after the old bill ran');

    // A paused bill A pays, split only with C. C settles up and leaves: the bill becomes A's own
    await reset();
    await db.collection('billings').insertOne({ ...after2, _id: new ObjectId(), name: 'Bal only C', sharedBy: [P.C._id], isActive: false, house: houseId });
    r = await call('C', 'PUT', '/user/leave-house');
    const onlyC = await db.collection('billings').findOne({ house: { $in: [houseId, null] }, name: 'Bal only C' });
    check('C leaves; the paused bill split only with C is left to A, who pays it', r.status < 300 && onlyC.house === null && onlyC.sharedBy.length === 1 && String(onlyC.sharedBy[0]) === id('A'), `${r.status} ${r.message ?? ''}; house ${onlyC.house}; split with ${onlyC.sharedBy.map(nameOf).join(', ')}`);
} finally {
    console.log(`\n${pass} passed, ${fail} failed`);
    if (failures.length) console.log('Failed:\n  ' + failures.join('\n  '));
    await client.close();
}
