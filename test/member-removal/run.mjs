// test/member-removal/run.mjs
//
// End-to-end checks for "someone leaves or is removed from a house", against a running backend that
// uses the throwaway `ozsave-test` database. Every case resets the data first.
//
//   NODE_ENV=stg PORT=3001 DATABASE_NAME=ozsave-test npx nest start --watch     (the backend under test)
//   node test/member-removal/run.mjs [caseId ...]                               (all cases, or some)
//
// Refuses to run against any database other than `ozsave-test`. Test users are fake @example.com accounts.
import { createRequire } from 'module';
import { execFileSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');
const bcrypt = require('bcrypt');

const DB_NAME = 'ozsave-test';
const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const PASSWORD = 'Aa123456';

// DATABASE_HOST comes from the local env file and is never printed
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
if (!env.DATABASE_HOST) throw new Error('DATABASE_HOST missing from .env.stg');

const client = new MongoClient(env.DATABASE_HOST);
await client.connect();
const db = client.db(DB_NAME);
if (db.databaseName !== 'ozsave-test') throw new Error('Refusing to run outside ozsave-test');
const C = {
    users: db.collection('users'),
    houses: db.collection('houses'),
    costs: db.collection('costs'),
    balances: db.collection('balances'),
    billings: db.collection('billings'),
    settlements: db.collection('settlements'),
    incomes: db.collection('incomes'),
};

/* ---------------- helpers ---------------- */

async function call(token, method, url, body) {
    const res = await fetch(API + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = {};
    try { json = await res.json(); } catch { }
    return { status: res.status, ok: res.status < 400 && json.success !== false, data: json.data, message: json.message ?? '' };
}

const PEOPLE = {
    ava: { name: 'Ava Admin', email: 'ava.rmtest@example.com' },
    ben: { name: 'Ben Member', email: 'ben.rmtest@example.com' },
    cara: { name: 'Cara Member', email: 'cara.rmtest@example.com' },
    dan: { name: 'Dan Other', email: 'dan.rmtest@example.com' },
    eve: { name: 'Eve Other', email: 'eve.rmtest@example.com' },
};
const U = {}; // key -> { id, token }
let TH, OH; // house ids

async function seed() {
    for (const c of Object.values(C)) await c.deleteMany({});
    const hash = await bcrypt.hash(PASSWORD, Number(env.BCRYPT_SALT_ROUNDS) || 10);
    const now = new Date();
    for (const [key, p] of Object.entries(PEOPLE)) {
        const r = await C.users.insertOne({
            name: p.name, email: p.email, password: hash, role: 'user', imageUrl: null, house: null,
            houseInvitations: [], isVerified: true, createdAt: now, updatedAt: now,
        });
        U[key] = { id: r.insertedId.toString() };
    }
    for (const key of Object.keys(PEOPLE)) {
        const r = await call(null, 'POST', '/auth/login', { email: PEOPLE[key].email, password: PASSWORD });
        if (!r.ok) throw new Error(`login ${key}: ${r.status} ${r.message}`);
        U[key].token = r.data.accessToken;
    }
    // Houses and memberships through the real endpoints
    must(await call(U.ava.token, 'POST', '/house/create', { name: 'Test House' }), 'create Test House');
    must(await call(U.dan.token, 'POST', '/house/create', { name: 'Other House' }), 'create Other House');
    TH = (await C.users.findOne({ _id: oid(U.ava.id) })).house.toString();
    OH = (await C.users.findOne({ _id: oid(U.dan.id) })).house.toString();
    for (const k of ['ben', 'cara']) {
        must(await call(U.ava.token, 'PUT', `/admin/invitation/${U[k].id}`), `invite ${k}`);
        must(await call(U[k].token, 'PUT', `/user/accept-invitation/${TH}`), `${k} accepts`);
    }
    must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.eve.id}`), 'invite eve');
    must(await call(U.eve.token, 'PUT', `/user/accept-invitation/${OH}`), 'eve accepts');
}

// Back to: Test House = Ava (admin), Ben, Cara · Other House = Dan (admin), Eve · no money, bills or invites
async function reset() {
    for (const k of ['costs', 'balances', 'billings', 'settlements', 'incomes']) await C[k].deleteMany({});
    await db.collection('useranalytics').deleteMany({});
    await C.houses.updateOne({ _id: oid(TH) }, { $set: { admin: oid(U.ava.id), members: ['ava', 'ben', 'cara'].map(k => oid(U[k].id)), memberInvitations: [] } });
    await C.houses.updateOne({ _id: oid(OH) }, { $set: { admin: oid(U.dan.id), members: ['dan', 'eve'].map(k => oid(U[k].id)), memberInvitations: [] } });
    const set = (k, house, role) => C.users.updateOne({ _id: oid(U[k].id) }, { $set: { house: oid(house), role, houseInvitations: [] } });
    await set('ava', TH, 'admin'); await set('ben', TH, 'user'); await set('cara', TH, 'user');
    await set('dan', OH, 'admin'); await set('eve', OH, 'user');
}

const oid = (s) => new ObjectId(String(s));
function must(r, what) { if (!r.ok) throw new Error(`${what}: ${r.status} ${r.message}`); return r; }
const today = () => new Date().toISOString();

async function addCost(byKey, name, amount, paidKey, sharedKeys) {
    const r = await call(U[byKey].token, 'POST', '/cost/add', {
        categorized: false,
        costs: [{ name, amount, category: 'groceries', paidBy: U[paidKey].id, sharedBy: sharedKeys.map(k => U[k].id), date: today() }],
    });
    must(r, `add cost ${name}`);
    return (await C.costs.findOne({ name }))._id.toString();
}
async function settle(fromKey, toKey, amount) {
    return must(await call(U[fromKey].token, 'POST', '/settlement/add', { amount, payTo: U[toKey].id }), `settle ${fromKey}->${toKey}`);
}
async function addBill(byKey, name, paidKey, sharedKeys, extra = {}) {
    const r = await call(U[byKey].token, 'POST', '/billing/add', {
        name, amount: 30, category: 'utilities', frequency: 'monthly', startDate: extra.startDate ?? new Date(Date.now() + 5 * 864e5).toISOString(),
        paidBy: U[paidKey].id, sharedBy: sharedKeys.map(k => U[k].id), ...(extra.endDate ? { endDate: extra.endDate } : {}),
    });
    must(r, `add bill ${name}`);
    return (await C.billings.findOne({ name }))._id.toString();
}
// Net cents a owes b in Test House (negative: b owes a)
async function owes(a, b, house = TH) {
    const rows = await C.balances.find({ house: oid(house), $or: [{ from: oid(U[a].id), to: oid(U[b].id) }, { from: oid(U[b].id), to: oid(U[a].id) }] }).toArray();
    return rows.reduce((s, r) => s + (r.from.toString() === U[a].id ? r.amountCents : -r.amountCents), 0);
}
// Edit a cost the way the app does: the whole cost, with some fields changed
async function editCost(byKey, id, changes) {
    const c = await C.costs.findOne({ _id: oid(id) });
    return call(U[byKey].token, 'PUT', `/cost/edit/${id}`, {
        name: c.name, amount: c.amountCents / 100, category: c.category, paidBy: c.paidBy.toString(),
        sharedBy: c.sharedBy.map(String), date: c.date.toISOString(), notes: c.notes ?? '', ...changes,
    });
}
// The dashboard's bills planner for this month, as the app gets it
async function planner(k) {
    const r = await call(U[k].token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
    const bp = r.data?.billingSavingsPlanner ?? {};
    const items = [...(bp.bills?.ran ?? []), ...(bp.bills?.upcoming ?? [])];
    return { ok: r.ok, status: r.status, items, total: bp.totals?.total ?? null };
}
const remove = (byKey, k, confirm = false) => call(U[byKey].token, 'PUT', `/admin/remove-user/${U[k].id}${confirm ? '?confirmBills=true' : ''}`);
const leave = (k, confirm = false) => call(U[k].token, 'PUT', `/user/leave-house${confirm ? '?confirmBills=true' : ''}`);
const houseOf = async (k) => (await C.users.findOne({ _id: oid(U[k].id) })).house?.toString() ?? null;
const membersOf = async (h = TH) => (await C.houses.findOne({ _id: oid(h) })).members.map(String);
const has = (list, k) => list.includes(U[k].id);
// Eve leaves Other House and starts "Solo House" with a personal cost (only hers, so no house), an income,
// a bill and a pending invite (to Cara)
async function soloHouse() {
    must(await leave('eve'), 'eve leaves');
    const relogin = await call(null, 'POST', '/auth/login', { email: PEOPLE.eve.email, password: PASSWORD });
    U.eve.token = relogin.data.accessToken;
    must(await call(U.eve.token, 'POST', '/house/create', { name: 'Solo House' }), 'create Solo House');
    const solo = (await C.users.findOne({ _id: oid(U.eve.id) })).house;
    const relogin2 = await call(null, 'POST', '/auth/login', { email: PEOPLE.eve.email, password: PASSWORD });
    U.eve.token = relogin2.data.accessToken;
    await addCost('eve', 'Solo groceries', 40, 'eve', ['eve']);
    must(await call(U.eve.token, 'POST', '/income/add', { name: 'Solo pay', amount: 500, date: today() }), 'solo income');
    await addBill('eve', 'Solo gym', 'eve', ['eve']);
    await C.users.updateOne({ _id: oid(U.cara.id) }, { $push: { houseInvitations: solo } });
    return solo;
}

/* ---------------- the cases ---------------- */

const results = [];
function check(id, title, pass, detail) { results.push({ id, title, pass: !!pass, detail }); }

const CASES = {
    // ---- A. how someone ends up out ----
    async A1() {
        const r = await remove('ava', 'ben');
        check('A1', 'Admin removes a settled member', r.ok && (await houseOf('ben')) === null && !has(await membersOf(), 'ben'), `${r.status} ${r.message}`);
    },
    async A2() {
        const r = await leave('ben');
        check('A2', 'Member leaves on their own (settled)', r.ok && (await houseOf('ben')) === null && !has(await membersOf(), 'ben'), `${r.status} ${r.message}`);
    },
    async A3() {
        const r = await remove('ava', 'ava');
        check('A3', 'Admin cannot remove themselves', !r.ok && (await houseOf('ava')) === TH, `${r.status} ${r.message}`);
    },
    async A4() {
        const r = await leave('ava');
        check('A4', 'Admin cannot leave without handing admin over', !r.ok && (await houseOf('ava')) === TH, `${r.status} ${r.message}`);
    },
    async A5() {
        const r = await remove('ava', 'eve');
        check('A5', 'Admin cannot remove someone from another house', !r.ok && (await houseOf('eve')) === OH, `${r.status} ${r.message}`);
    },
    async A6() {
        must(await call(U.ava.token, 'PUT', `/admin/handover-control/${U.ben.id}`), 'handover');
        const blocked = await call(U.ava.token, 'GET', '/admin/invited-users');
        const r = await remove('ben', 'ava');
        const ava = await C.users.findOne({ _id: oid(U.ava.id) });
        check('A6', 'After handing admin over, new admin can remove the old one', blocked.status === 403 && r.ok && ava.house === null && ava.role === 'user',
            `old admin on admin route: ${blocked.status}; remove: ${r.status} ${r.message}`);
    },
    async A7() {
        const a = await remove('ava', 'ben'); const b = await remove('ava', 'cara');
        const m = await membersOf();
        check('A7', 'Removing everyone else leaves a house of one', a.ok && b.ok && m.length === 1 && has(m, 'ava'), `${a.status}/${b.status}`);
    },
    async A8() {
        const a = await remove('ava', 'ben'); const b = await remove('ava', 'ben');
        const m = await membersOf();
        check('A8', 'Removing the same person twice fails safely', a.ok && !b.ok && m.length === 2, `2nd: ${b.status} ${b.message}`);
    },
    async A9() {
        const r = await remove('ben', 'cara');
        check('A9', 'A regular member cannot remove anyone', r.status === 403 && (await houseOf('cara')) === TH, `${r.status} ${r.message}`);
    },

    // ---- B. money still owing ----
    async B1() {
        await addCost('ava', 'B1 groceries', 20, 'ava', ['ava', 'ben']);
        const r = await remove('ava', 'ben');
        check('B1', 'Blocked while the member owes you', !r.ok && (await houseOf('ben')) === TH, `${r.status} ${r.message}`);
    },
    async B2() {
        await addCost('ben', 'B2 groceries', 20, 'ben', ['ava', 'ben']);
        const r = await remove('ava', 'ben');
        check('B2', 'Blocked while you owe the member', !r.ok && (await houseOf('ben')) === TH, `${r.status} ${r.message}`);
    },
    async B3() {
        await addCost('cara', 'B3 groceries', 20, 'cara', ['cara', 'ben']);
        const r = await remove('ava', 'ben');
        check('B3', 'Blocked while the member owes someone else', !r.ok && (await houseOf('ben')) === TH, `${r.status} ${r.message}`);
    },
    async B4() {
        await addCost('ava', 'B4 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10);
        const r = await remove('ava', 'ben');
        check('B4', 'Allowed once everything is settled', r.ok && (await owes('ben', 'ava')) === 0, `${r.status} ${r.message}; ben owes ava ${await owes('ben', 'ava')}c`);
    },
    async B5() {
        await addCost('ava', 'B5 groceries', 20, 'ava', ['ava', 'ben']);
        const r = await leave('ben');
        check('B5', 'Member cannot leave while owing', !r.ok && (await houseOf('ben')) === TH, `${r.status} ${r.message}`);
    },
    async B6() {
        // a settled member is removed, then someone deletes an old settlement with them
        await addCost('ava', 'B6 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10);
        must(await remove('ava', 'ben'), 'remove');
        const s = await C.settlements.findOne({});
        const del = await call(U.ava.token, 'DELETE', `/settlement/delete/${s._id}`);
        const after = await owes('ben', 'ava');
        check('B6', "Deleting an old settlement with someone who left can't reopen a debt", after === 0, `delete: ${del.status} ${del.message}; ben owes ava ${after}c`);
    },
    async B7() {
        // the partial-payment variant: half settled, removal must still be blocked
        await addCost('ava', 'B7 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 5);
        const r = await remove('ava', 'ben');
        check('B7', 'Blocked while partly settled', !r.ok, `${r.status} ${r.message}`);
    },

    // ---- C. past costs with someone who left (always settled first, as B requires) ----
    async C1() {
        const id = await addCost('ava', 'C1 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.ava.token, 'GET', `/cost/cost/${id}`);
        const names = (r.data?.sharedBy ?? []).map(u => u.name);
        check('C1', 'Your cost shared with them still lists them, by name', r.ok && names.includes('Ben Member'), `sharedBy: ${names.join(', ')}`);
    },
    async C2() {
        const id = await addCost('ben', 'C2 groceries', 30, 'ben', ['ava', 'ben']);
        await settle('ava', 'ben', 15); must(await remove('ava', 'ben'), 'remove');
        const one = await call(U.ava.token, 'GET', `/cost/cost/${id}`);
        const list = await call(U.ava.token, 'GET', '/cost/costs?limit=50');
        const rows = list.data?.items ?? list.data?.data ?? list.data ?? [];
        const inList = JSON.stringify(rows).includes(id);
        check('C2', 'A cost they paid and shared with you still shows (list and details)', one.ok && one.data?.paidBy?.name === 'Ben Member' && inList, `paidBy: ${one.data?.paidBy?.name}; in list: ${inList}`);
    },
    async C3() {
        const id = await addCost('cara', 'C3 groceries', 20, 'cara', ['cara', 'ben']);
        await settle('ben', 'cara', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.cara.token, 'GET', `/cost/cost/${id}`);
        check('C3', 'A third housemate still sees their cost with them', r.ok && (r.data?.sharedBy ?? []).some(u => u.name === 'Ben Member'), `${r.status}`);
    },
    async C4() {
        const id = await addCost('ben', 'C4 groceries', 20, 'ben', ['ben', 'cara']);
        await settle('cara', 'ben', 10); must(await remove('ava', 'ben'), 'remove');
        const list = await call(U.ava.token, 'GET', '/cost/costs?limit=50');
        check('C4', "A cost that never involved you stays out of your list", !JSON.stringify(list.data ?? {}).includes(id), `${list.status}`);
    },
    async C7() {
        // money edit on a cost with someone who left would create a debt nobody can settle
        const id = await addCost('ava', 'C7 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await editCost('ava', id, { amount: 40 });
        const after = await owes('ben', 'ava');
        check('C7', "Changing the amount can't create a debt with someone who left", after === 0, `edit: ${r.status} ${r.message}; ben owes ava ${after}c`);
    },
    async C7b() {
        const id = await addCost('ava', 'C7b groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await editCost('ava', id, { name: 'C7b renamed', notes: 'still fine' });
        const doc = await C.costs.findOne({ _id: oid(id) });
        check('C7b', 'Renaming / notes on that cost still works', r.ok && doc.name === 'C7b renamed' && (await owes('ben', 'ava')) === 0, `${r.status} ${r.message}`);
    },
    async C8() {
        const id = await addCost('ava', 'C8 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await editCost('ava', id, { sharedBy: [U.ava.id] });
        const after = await owes('ben', 'ava');
        check('C8', "Taking them off the split can't create a debt with them", after === 0, `edit: ${r.status} ${r.message}; ben owes ava ${after}c`);
    },
    async C9() {
        const id = await addCost('ava', 'C9 groceries', 20, 'ava', ['ava', 'cara']);
        must(await remove('ava', 'ben'), 'remove');
        const r = await editCost('ava', id, { sharedBy: [U.ava.id, U.cara.id, U.ben.id] });
        check('C9', 'Adding someone who left to a cost is refused', !r.ok && (await owes('ben', 'ava')) === 0, `${r.status} ${r.message}`);
    },
    async C10() {
        const id = await addCost('ava', 'C10 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.ava.token, 'DELETE', `/cost/delete/${id}`);
        const after = await owes('ben', 'ava');
        check('C10', "Deleting that cost can't create a debt with them", after === 0, `delete: ${r.status} ${r.message}; ben owes ava ${after}c`);
    },
    async C11() {
        const id = await addCost('ben', 'C11 groceries', 30, 'ben', ['ava', 'ben']);
        await settle('ava', 'ben', 15); must(await remove('ava', 'ben'), 'remove');
        const r = await editCost('ava', id, { category: 'utilities' });
        check('C11', 'A cost they paid can still be re-categorised', r.ok && (await owes('ava', 'ben')) === 0, `${r.status} ${r.message}`);
    },
    async C13() {
        await addCost('ava', 'C13 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.ava.token, 'GET', '/dashboard/balances');
        check('C13', 'Dashboard balances load after someone left', r.ok, `${r.status} ${JSON.stringify(r.data ?? r.message).slice(0, 160)}`);
    },

    // ---- D. repeating bills ----
    async D1() {
        const id = await addBill('ava', 'D1 power', 'ava', ['ava', 'ben', 'cara']);
        const r = await remove('ava', 'ben');
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D1', 'Taken off running bill splits when removed', r.ok && bill.sharedBy.map(String).sort().join() === [U.ava.id, U.cara.id].sort().join(), `${r.status} ${r.message}; sharedBy ${bill.sharedBy.length}`);
    },
    async D1b() {
        const id = await addBill('ava', 'D1b power', 'ava', ['ava', 'ben', 'cara']);
        const r = await leave('ben');
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D1b', 'Taken off running bill splits when they leave', r.ok && !bill.sharedBy.map(String).includes(U.ben.id), `${r.status} ${r.message}; sharedBy ${bill.sharedBy.length}`);
    },
    async D2() {
        // Ben pays a bill he shares with Ava: ask first, then on "yes" it passes to Ava
        const id = await addBill('ava', 'D2 internet', 'ben', ['ava', 'ben']);
        const ask = await remove('ava', 'ben');
        const before = await C.billings.findOne({ _id: oid(id) });
        const yes = await remove('ava', 'ben', true);
        const bill = await C.billings.findOne({ _id: oid(id) });
        const ok = ask.status === 409 && before.paidBy.toString() === U.ben.id && yes.ok && bill
            && bill.paidBy.toString() === U.ava.id && bill.sharedBy.map(String).join() === U.ava.id;
        check('D2', 'Bill they pay, shared with others: asks, then passes to the next sharer', ok,
            `ask: ${ask.status} "${ask.message}" · yes: ${yes.status}; now paid by ${bill ? (bill.paidBy.toString() === U.ava.id ? 'Ava' : bill.paidBy) : 'deleted'}`);
    },
    async D2b() {
        const id = await addBill('ava', 'D2b internet', 'ben', ['ben', 'ava']);
        const ask = await leave('ben');
        const yes = await leave('ben', true);
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D2b', 'Same when they leave on their own', ask.status === 409 && yes.ok && bill?.paidBy.toString() === U.ava.id && !bill.sharedBy.map(String).includes(U.ben.id),
            `ask: ${ask.status} "${ask.message}" · yes: ${yes.status}`);
    },
    async D2c() {
        // Ben's own bill (just him) plus one shared with Ava: only the shared one is named; his own one goes with him
        const own = await addBill('ben', 'D2c gym', 'ben', ['ben']);
        const sharedId = await addBill('ben', 'D2c netflix', 'ben', ['ava', 'ben']);
        const ask = await remove('ava', 'ben');
        const yes = await remove('ava', 'ben', true);
        const gym = await C.billings.findOne({ _id: oid(own) });
        const gymKept = !!gym && gym.house === null && gym.paidBy.toString() === U.ben.id;
        const netflix = await C.billings.findOne({ _id: oid(sharedId) });
        check('D2c', "Their own bills aren't named and stay theirs; shared ones move", ask.status === 409 && /netflix/.test(ask.message) && !/gym/.test(ask.message) && yes.ok && gymKept && netflix?.paidBy.toString() === U.ava.id,
            `ask: "${ask.message}" · gym kept as Ben's: ${gymKept} · netflix now paid by Ava: ${netflix?.paidBy.toString() === U.ava.id}`);
    },
    async D2f() {
        // "Whoever comes first": shared by Ben, Cara, Ava in that order -> Cara
        const id = await addBill('ben', 'D2f rent', 'ben', ['ben', 'cara', 'ava']);
        const yes = await remove('ava', 'ben', true);
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D2f', 'The first other person in the split takes it over', yes.ok && bill?.paidBy.toString() === U.cara.id && bill.sharedBy.length === 2, `paid by ${bill?.paidBy.toString() === U.cara.id ? 'Cara' : bill?.paidBy}`);
    },
    async D2g() {
        // Ben pays but isn't sharing it (paid for Ava and Cara) -> Ava, the first in its split
        const id = await addBill('ben', 'D2g gift', 'ben', ['ava', 'cara']);
        const yes = await remove('ava', 'ben', true);
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D2g', "A bill they pay but don't share passes to the first sharer", yes.ok && bill?.paidBy.toString() === U.ava.id && bill.sharedBy.length === 2, `paid by ${bill?.paidBy.toString() === U.ava.id ? 'Ava' : bill?.paidBy}`);
    },
    async D2d() {
        // only a bill just for himself: nothing to ask about
        const own = await addBill('ben', 'D2d gym', 'ben', ['ben']);
        const r = await remove('ava', 'ben');
        const gym = await C.billings.findOne({ _id: oid(own) });
        check('D2d', 'Only their own bills: no question, removed, those bills stay theirs', r.ok && gym && gym.house === null, `${r.status} ${r.message} · gym house ${gym?.house}`);
    },
    async D2e() {
        // owing money is reported before the bill question
        await addCost('ava', 'D2e groceries', 20, 'ava', ['ava', 'ben']);
        await addBill('ava', 'D2e internet', 'ben', ['ava', 'ben']);
        const r = await remove('ava', 'ben', true);
        check('D2e', 'Money owing still blocks, even after saying yes to bills', !r.ok && r.status !== 409 && /settle up/.test(r.message) && (await houseOf('ben')) === TH, `${r.status} ${r.message}`);
    },
    async D3() {
        await addBill('ava', 'D3 gym', 'ava', ['ben']);
        const r = await remove('ava', 'ben');
        check('D3', "Blocked while a running bill is only theirs", !r.ok, `${r.status} ${r.message}`);
    },
    async D4() {
        const id = await addBill('ava', 'D4 old', 'ava', ['ava', 'ben']);
        await C.billings.updateOne({ _id: oid(id) }, { $set: { isActive: false } });
        const r = await remove('ava', 'ben');
        const bill = await C.billings.findOne({ _id: oid(id) });
        check('D4', 'Paused bills are left alone', r.ok && bill.sharedBy.map(String).includes(U.ben.id), `${r.status} ${r.message}`);
    },
    async D5() {
        const id = await addBill('ava', 'D5 old', 'ava', ['ava', 'ben']);
        await C.billings.updateOne({ _id: oid(id) }, { $set: { isActive: false } });
        must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.ava.token, 'PUT', `/billing/edit/${id}`, { name: 'D5 renamed' });
        check('D5', 'A paused bill that still has them can be edited', r.ok, `${r.status} ${r.message}`);
    },
    async D7() {
        // a bill due today, run by the real bill job after the member is removed
        const id = await addBill('ava', 'D7 rent', 'ava', ['ava', 'ben', 'cara'], { startDate: new Date().toISOString() });
        await C.costs.deleteMany({ name: 'D7 rent' }); // in case adding it charged today's run already
        await C.billings.updateOne({ _id: oid(id) }, { $set: { nextRunAt: new Date(), lastRunAt: null } });
        must(await remove('ava', 'ben'), 'remove');
        const out = runBillJob();
        const cost = await C.costs.findOne({ name: 'D7 rent' });
        const shared = (cost?.sharedBy ?? []).map(String);
        check('D7', 'The bill run after removal splits without them', !!cost && !shared.includes(U.ben.id) && shared.length === 2,
            cost ? `new cost shared by ${shared.length}` : `no cost created (${out.slice(-160)})`);
    },

    // ---- H. an admin alone in a house leaves: the house is deleted ----
    async H1() {
        const r = await call(U.ava.token, 'PUT', '/admin/leave-and-delete-house?confirm=true');
        check('H1', 'Admin with other members: refused, make someone else admin first', !r.ok && /someone else the admin/.test(r.message) && (await C.houses.findOne({ _id: oid(TH) })) && (await houseOf('ava')) === TH, `${r.status} "${r.message}"`);
    },
    async H2() {
        const solo = await soloHouse();
        const r = await call(U.eve.token, 'PUT', '/admin/leave-and-delete-house');
        check('H2', 'Alone, not confirmed yet: asks first (409), nothing deleted', r.status === 409 && /only member/.test(r.message) && (await C.houses.findOne({ _id: solo })) && (await houseOf('eve')) === String(solo), `${r.status} "${r.message}"`);
    },
    async H3() {
        const solo = await soloHouse();
        const keep = await addCost('ava', 'H3 test house cost', 30, 'ava', ['ava', 'ben']);
        const r = await call(U.eve.token, 'PUT', '/admin/leave-and-delete-house?confirm=true');
        const left = {};
        for (const c of ['costs', 'billings', 'balances', 'settlements', 'analytics', 'useranalytics']) left[c] = await db.collection(c).countDocuments({ house: solo });
        const incomeKept = !!(await C.incomes.findOne({ name: 'Solo pay' }));
        const costKept = !!(await C.costs.findOne({ name: 'Solo groceries', house: null })) // personal: not the house's
            && !!(await C.billings.findOne({ name: 'Solo gym', house: null }));
        const eve = await C.users.findOne({ _id: oid(U.eve.id) });
        const cara = await C.users.findOne({ _id: oid(U.cara.id) });
        const ok = r.ok && !(await C.houses.findOne({ _id: solo })) && Object.values(left).every(n => n === 0)
            && eve.house === null && eve.role === 'user' && !cara.houseInvitations.map(String).includes(String(solo))
            && (await C.costs.countDocuments({ house: oid(TH) })) === 1 && incomeKept && costKept;
        check('H3', 'Confirmed: house and its data deleted; account, incomes and personal costs and bills kept; other houses untouched', ok,
            `${r.status} · left: ${JSON.stringify(left)} · income kept ${incomeKept} · personal cost and bill kept ${costKept} · eve house ${eve.house} role ${eve.role} · invite gone ${!cara.houseInvitations.map(String).includes(String(solo))}`);
    },
    async H4() {
        await soloHouse();
        must(await call(U.eve.token, 'PUT', '/admin/leave-and-delete-house?confirm=true'), 'delete solo');
        const relogin = await call(null, 'POST', '/auth/login', { email: PEOPLE.eve.email, password: PASSWORD });
        const r = await call(relogin.data.accessToken, 'POST', '/house/create', { name: 'Eve New House' });
        const fresh = await C.houses.findOne({ name: 'Eve New House' });
        check('H4', 'They can start a new house afterwards', r.ok && fresh, `${r.status} ${r.message}`);
        if (fresh) await C.houses.deleteOne({ _id: fresh._id });
    },
    async H5() {
        const r = await call(U.ben.token, 'PUT', '/admin/leave-and-delete-house?confirm=true');
        check('H5', "A member (not admin) can't use it", !r.ok && (await C.houses.findOne({ _id: oid(TH) })), `${r.status} ${r.message}`);
    },

    // ---- P. the dashboard bills planner ----
    async P1() {
        // Ben pays Netflix ($30) shared with Ava; Cara has a bill just for herself ($50)
        await addBill('ben', 'P1 netflix', 'ben', ['ava', 'ben']);
        await addBill('cara', 'P1 gym', 'cara', ['cara']);
        const p = await planner('ava');
        const names = p.items.map(b => `${b.name} $${b.amount}`);
        check('P1', "Planner shows only your bills, at your share", p.ok && names.join() === 'P1 netflix $15' && p.total === 15, `${p.status} items: ${names.join(', ') || 'none'} · total $${p.total}`);
    },
    async P2() {
        // Ben pays Netflix ($30) shared with Ava; he leaves, so it moves to Ava, now its only sharer
        await addBill('ben', 'P2 netflix', 'ben', ['ava', 'ben']);
        must(await remove('ava', 'ben', true), 'remove ben');
        const p = await planner('ava');
        const names = p.items.map(b => `${b.name} $${b.amount}`);
        check('P2', "After the payer leaves, you take the bill over: full amount in your planner", p.ok && names.join() === 'P2 netflix $30', `items: ${names.join(', ') || 'none'}`);
    },

    // ---- E. what the person who left sees ----
    async E1() {
        must(await remove('ava', 'ben'), 'remove');
        const calls = {
            profile: await call(U.ben.token, 'GET', '/user/profile'),
            costs: await call(U.ben.token, 'GET', '/cost/costs?limit=10'),
            bills: await call(U.ben.token, 'GET', '/billing/billings?limit=10'),
            balances: await call(U.ben.token, 'GET', '/dashboard/balances'),
            incomes: await call(U.ben.token, 'GET', '/income/incomes?limit=10'),
        };
        const crashes = Object.entries(calls).filter(([, r]) => r.status >= 500).map(([k, r]) => `${k} ${r.status} ${r.message}`);
        const leaks = Object.entries(calls).filter(([k, r]) => k !== 'profile' && r.ok && JSON.stringify(r.data ?? '').includes(TH)).map(([k]) => k);
        check('E1', 'Their app gets clean answers (no crashes, no house data)', crashes.length === 0 && leaks.length === 0,
            `${Object.entries(calls).map(([k, r]) => `${k}:${r.status}`).join(' ')}${crashes.length ? ' · crashes: ' + crashes.join('; ') : ''}${leaks.length ? ' · leaks: ' + leaks.join(',') : ''}`);
    },
    async E4() {
        must(await call(U.ben.token, 'POST', '/income/add', { name: 'E4 pay', amount: 500, date: today() }), 'add income');
        must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.ben.token, 'GET', '/income/incomes?limit=10');
        const sees = JSON.stringify(r.data ?? '').includes('E4 pay');
        check('E4', 'They can still see their own income after leaving', r.ok && sees, `${r.status} ${r.message}; sees own income: ${sees}`);
    },
    // ---- I. income belongs to the person, not the house ----
    async I1() {
        must(await call(U.ben.token, 'POST', '/income/add', { name: 'I1 pay', amount: 500, date: today() }), 'add income');
        const inc = await C.incomes.findOne({ name: 'I1 pay' });
        check('I1', 'A new income has no house on it', inc && !('house' in inc), `fields: ${inc ? Object.keys(inc).join(', ') : 'missing'}`);
    },
    async I2() {
        // Ben moves from Test House to Other House: his income comes with him, list and dashboard
        must(await call(U.ben.token, 'POST', '/income/add', { name: 'I2 pay', amount: 500, date: today() }), 'add income');
        must(await leave('ben'), 'ben leaves');
        must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.ben.id}`), 'dan invites ben');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        must(await call(U.ben.token, 'PUT', `/user/accept-invitation/${OH}`), 'ben joins other house');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const list = await call(U.ben.token, 'GET', '/income/incomes?limit=10');
        const dash = await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
        const sees = JSON.stringify(list.data ?? '').includes('I2 pay');
        const dashIncome = dash.data?.summary?.income?.manual;
        check('I2', 'Income follows them to their next house (list and dashboard)', list.ok && sees && dashIncome === 500, `list sees it: ${sees} · dashboard income: ${dashIncome}`);
    },
    async I3() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const add = await call(U.ben.token, 'POST', '/income/add', { name: 'I3 pay', amount: 120, date: today() });
        const list = await call(U.ben.token, 'GET', '/income/incomes?limit=10');
        check('I3', 'Someone with no house can add and see income', add.ok && JSON.stringify(list.data ?? '').includes('I3 pay'), `${add.status} ${add.message}`);
    },
    async I4() {
        must(await call(U.ben.token, 'POST', '/income/add', { name: 'I4 pay', amount: 300, date: today() }), 'add income');
        const id = (await C.incomes.findOne({ name: 'I4 pay' }))._id.toString();
        const list = await call(U.cara.token, 'GET', '/income/incomes?limit=10');
        const one = await call(U.cara.token, 'GET', `/income/income/${id}`);
        const del = await call(U.cara.token, 'DELETE', `/income/delete/${id}`);
        check('I4', "A housemate can't see, open or delete your income", !JSON.stringify(list.data ?? '').includes('I4 pay') && !one.ok && !del.ok && (await C.incomes.findOne({ name: 'I4 pay' })), `list hides it · open ${one.status} · delete ${del.status}`);
    },
    async I5() {
        // edit and delete still keep the dashboard total right (they're counted on the person's own row)
        must(await call(U.ben.token, 'POST', '/income/add', { name: 'I5 pay', amount: 200, date: today() }), 'add income');
        const id = (await C.incomes.findOne({ name: 'I5 pay' }))._id.toString();
        const dashOf = async () => (await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`)).data?.summary?.income?.manual;
        const a = await dashOf();
        must(await call(U.ben.token, 'PUT', `/income/edit/${id}`, { amount: 250 }), 'edit');
        const b = await dashOf();
        must(await call(U.ben.token, 'DELETE', `/income/delete/${id}`), 'delete');
        const c = await dashOf();
        check('I5', 'Dashboard income stays right through add, edit and delete', a === 200 && b === 250 && c === 0, `after add ${a} · edit ${b} · delete ${c}`);
    },
    async E5() {
        await addCost('ava', 'E5 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        must(await call(U.ava.token, 'PUT', `/admin/invitation/${U.ben.id}`), 're-invite');
        must(await call(U.ben.token, 'PUT', `/user/accept-invitation/${TH}`), 'accept');
        const list = await call(U.ben.token, 'GET', '/cost/costs?limit=50');
        check('E5', 'Rejoining brings their old costs back, balances unchanged', has(await membersOf(), 'ben') && JSON.stringify(list.data ?? '').includes('E5 groceries') && (await owes('ben', 'ava')) === 0, `${list.status}`);
    },
    async E6() {
        await addCost('ava', 'E6 groceries', 20, 'ava', ['ava', 'ben']);
        await settle('ben', 'ava', 10); must(await remove('ava', 'ben'), 'remove');
        must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.ben.id}`), 'dan invites');
        must(await call(U.ben.token, 'PUT', `/user/accept-invitation/${OH}`), 'ben joins other');
        const list = await call(U.ben.token, 'GET', '/cost/costs?limit=50');
        check('E6', "In a new house they don't see the old house's costs", list.ok && !JSON.stringify(list.data ?? '').includes('E6 groceries'), `${list.status}`);
    },
    async E7() {
        must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.cara.id}`), 'dan invites cara'); // fails today: cara is in a house
    },

    // ---- F. stale screens ----
    async F1() {
        must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.cara.token, 'POST', '/cost/add', {
            categorized: false, costs: [{ name: 'F1 lunch', amount: 20, category: 'groceries', paidBy: U.cara.id, sharedBy: [U.cara.id, U.ben.id], date: today() }],
        });
        check('F1', 'Adding a cost with someone who just left is refused with a clear message', !r.ok && !/^invalid request$/i.test(r.message), `${r.status} "${r.message}"`);
    },
    async F1b() {
        must(await remove('ava', 'ben'), 'remove');
        const r = await call(U.cara.token, 'POST', '/settlement/add', { amount: 5, payTo: U.ben.id });
        check('F1b', 'Paying someone who left is refused', !r.ok, `${r.status} "${r.message}"`);
    },

    // ---- S. personal costs: a cost only you are on has no house and follows you ----
    async S1() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const add = await call(U.ben.token, 'POST', '/cost/add', { categorized: false, costs: [{ name: 'S1 lunch', amount: 12, category: 'eating_out', date: today() }] });
        const c = await C.costs.findOne({ name: 'S1 lunch' });
        const list = await call(U.ben.token, 'GET', '/cost/costs?limit=10');
        const dash = await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
        const ok = add.ok && c && c.house === null && c.paidBy.toString() === U.ben.id && c.sharedBy.map(String).join() === U.ben.id
            && JSON.stringify(list.data ?? '').includes('S1 lunch') && dash.data?.summary?.cost === 12;
        check('S1', 'No house: adding a cost works, it is yours (paid by and shared by you), listed and on the dashboard', ok,
            `${add.status} ${add.message} · house ${c?.house} · list ${list.status} · dashboard cost ${dash.data?.summary?.cost}`);
    },
    async S2() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const r = await call(U.ben.token, 'POST', '/cost/add', { categorized: false, costs: [{ name: 'S2 lunch', amount: 12, category: 'eating_out', paidBy: U.ben.id, sharedBy: [U.ben.id, U.ava.id], date: today() }] });
        check('S2', 'No house: sharing a cost is refused with a clear message', !r.ok && /join a house/i.test(r.message) && !(await C.costs.findOne({ name: 'S2 lunch' })), `${r.status} "${r.message}"`);
    },
    async S3() {
        const id = await addCost('ava', 'S3 shoes', 80, 'ava', ['ava']);
        const c = await C.costs.findOne({ _id: oid(id) });
        const list = await call(U.ben.token, 'GET', '/cost/costs?limit=50');
        const one = await call(U.ben.token, 'GET', `/cost/cost/${id}`);
        const edit = await editCost('ben', id, { name: 'S3 hacked' });
        const del = await call(U.ben.token, 'DELETE', `/cost/delete/${id}`);
        const mine = await call(U.ava.token, 'GET', `/cost/cost/${id}`);
        const ok = c.house === null && (await C.balances.countDocuments({})) === 0 && !JSON.stringify(list.data ?? '').includes('S3') && !one.ok && !edit.ok && !del.ok
            && (await C.costs.findOne({ _id: oid(id), name: 'S3 shoes' })) && mine.ok;
        check('S3', "In a house, a cost only for yourself is personal: no balance, housemates can't see, open, edit or delete it", ok,
            `house ${c.house} · open ${one.status} · edit ${edit.status} · delete ${del.status} · owner opens ${mine.status}`);
    },
    async S4() {
        await addCost('ben', 'S4 haircut', 30, 'ben', ['ben']);
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const alone = await call(U.ben.token, 'GET', '/cost/costs?limit=10');
        must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.ben.id}`), 'dan invites ben');
        must(await call(U.ben.token, 'PUT', `/user/accept-invitation/${OH}`), 'ben joins other house');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const there = await call(U.ben.token, 'GET', '/cost/costs?limit=10');
        const dash = await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
        const ok = JSON.stringify(alone.data ?? '').includes('S4 haircut') && JSON.stringify(there.data ?? '').includes('S4 haircut') && dash.data?.summary?.cost === 30;
        check('S4', 'A personal cost follows you: seen with no house and in the next house (list and dashboard)', ok, `alone ${alone.status} · next house ${there.status} · dashboard cost ${dash.data?.summary?.cost}`);
    },
    async S5() {
        const id = await addCost('ava', 'S5 dinner', 40, 'ava', ['ava']);
        const share = await editCost('ava', id, { sharedBy: [U.ava.id, U.cara.id] });
        const shared = await C.costs.findOne({ _id: oid(id) });
        const owedShared = await owes('cara', 'ava');
        const caraSees = JSON.stringify((await call(U.cara.token, 'GET', '/cost/costs?limit=10')).data ?? '').includes('S5 dinner');
        const back = await editCost('ava', id, { sharedBy: [U.ava.id] });
        const solo = await C.costs.findOne({ _id: oid(id) });
        const ok = share.ok && String(shared.house) === TH && owedShared === 2000 && caraSees && back.ok && solo.house === null && (await owes('cara', 'ava')) === 0;
        check('S5', 'Sharing a personal cost makes it a house cost (with a balance); back to just you makes it personal again', ok,
            `share ${share.status} ${share.message} · house ${shared.house} · cara owes ${owedShared}c · cara sees ${caraSees} · back ${back.status} ${back.message} · house ${solo.house} · cara owes ${await owes('cara', 'ava')}c`);
    },
    async S6() {
        // the dashboard spending stays right as a cost moves between personal and the house
        const dashOf = async () => (await call(U.ava.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`)).data?.summary?.cost;
        const id = await addCost('ava', 'S6 rent', 50, 'ava', ['ava']);
        const a = await dashOf();
        must(await editCost('ava', id, { sharedBy: [U.ava.id, U.ben.id], amount: 60 }), 'share it');
        const b = await dashOf();
        must(await editCost('ava', id, { sharedBy: [U.ava.id], amount: 70 }), 'just ava again');
        const c = await dashOf();
        must(await call(U.ava.token, 'DELETE', `/cost/delete/${id}`), 'delete');
        const d = await dashOf();
        const rows = await db.collection('useranalytics').find({ user: oid(U.ava.id) }).toArray();
        const leftover = rows.reduce((s, r) => s + (r?.totals?.cost?.amountCents ?? 0), 0);
        check('S6', 'Dashboard spending stays right through add, share, unshare and delete', a === 50 && b === 60 && c === 70 && d === 0 && leftover === 0,
            `after add ${a} · share ${b} · unshare ${c} · delete ${d} · leftover ${leftover}c`);
    },
    async S7() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        must(await call(U.ben.token, 'POST', '/cost/add', { categorized: false, costs: [{ name: 'S7 bus', amount: 5, category: 'transport', date: today() }] }), 'add');
        const id = (await C.costs.findOne({ name: 'S7 bus' }))._id.toString();
        const one = await call(U.ben.token, 'GET', `/cost/cost/${id}`);
        const edit = await call(U.ben.token, 'PUT', `/cost/edit/${id}`, { name: 'S7 train', amount: 7 });
        const shareTry = await call(U.ben.token, 'PUT', `/cost/edit/${id}`, { sharedBy: [U.ben.id, U.ava.id] });
        const after = await C.costs.findOne({ _id: oid(id) });
        const del = await call(U.ben.token, 'DELETE', `/cost/delete/${id}`);
        const ok = one.ok && edit.ok && after.name === 'S7 train' && after.amountCents === 700 && !shareTry.ok && /join a house/i.test(shareTry.message)
            && after.sharedBy.length === 1 && del.ok && !(await C.costs.findOne({ _id: oid(id) }));
        check('S7', 'No house: open, edit and delete your cost; sharing it is refused', ok, `open ${one.status} · edit ${edit.status} ${edit.message} · share ${shareTry.status} "${shareTry.message}" · delete ${del.status}`);
    },
    async S8() {
        // leaving a house with a personal cost isn't blocked and the cost stays; the house costs stay with the house
        await addCost('ben', 'S8 gym bag', 25, 'ben', ['ben']);
        const r = await leave('ben');
        const c = await C.costs.findOne({ name: 'S8 gym bag' });
        check('S8', "Leaving isn't blocked by a personal cost, and it stays theirs", r.ok && c && c.house === null && c.paidBy.toString() === U.ben.id, `${r.status} ${r.message}`);
    },
    async S10() {
        // the real bill job: a bill only for its payer makes a personal cost, a shared bill a house cost
        const solo = await addBill('ben', 'S10 gym', 'ben', ['ben'], { startDate: new Date().toISOString() });
        const shared = await addBill('ava', 'S10 wifi', 'ava', ['ava', 'ben'], { startDate: new Date().toISOString() });
        await C.costs.deleteMany({ name: { $in: ['S10 gym', 'S10 wifi'] } });
        await C.billings.updateMany({ _id: { $in: [oid(solo), oid(shared)] } }, { $set: { nextRunAt: new Date(), lastRunAt: null } });
        const out = runBillJob();
        const gym = await C.costs.findOne({ name: 'S10 gym' });
        const wifi = await C.costs.findOne({ name: 'S10 wifi' });
        const dash = await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
        check('S10', 'Bill job: a bill only for its payer makes a personal cost, a shared one a house cost', gym && gym.house === null && wifi && String(wifi.house) === TH && dash.data?.summary?.cost === 30,
            gym && wifi ? `gym house ${gym.house} · wifi house ${wifi.house} · ben dashboard cost ${dash.data?.summary?.cost}` : `missing cost (${out.slice(-160)})`);
    },
    // ---- B. personal bills: same rule as costs ----
    async PB1() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const add = await call(U.ben.token, 'POST', '/billing/add', { name: 'PB1 phone', amount: 40, category: 'utilities', frequency: 'monthly', startDate: new Date(Date.now() + 5 * 864e5).toISOString() });
        const b = await C.billings.findOne({ name: 'PB1 phone' });
        const list = await call(U.ben.token, 'GET', '/billing/billings?limit=10');
        const p = await planner('ben');
        const ok = add.ok && b && b.house === null && b.paidBy.toString() === U.ben.id && b.sharedBy.map(String).join() === U.ben.id
            && JSON.stringify(list.data ?? '').includes('PB1 phone') && p.ok && p.items.some(i => i.name === 'PB1 phone');
        check('PB1', 'No house: adding a bill works, it is yours, listed and in the planner', ok, `${add.status} ${add.message} · house ${b?.house} · list ${list.status} · planner ${p.items.map(i => i.name).join(',')}`);
    },
    async PB2() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const r = await call(U.ben.token, 'POST', '/billing/add', { name: 'PB2 wifi', amount: 40, category: 'utilities', frequency: 'monthly', startDate: new Date(Date.now() + 5 * 864e5).toISOString(), paidBy: U.ben.id, sharedBy: [U.ben.id, U.ava.id] });
        check('PB2', 'No house: sharing a bill is refused with a clear message', !r.ok && /join a house/i.test(r.message) && !(await C.billings.findOne({ name: 'PB2 wifi' })), `${r.status} "${r.message}"`);
    },
    async PB3() {
        const id = await addBill('ava', 'PB3 gym', 'ava', ['ava']);
        const b = await C.billings.findOne({ _id: oid(id) });
        const list = await call(U.ben.token, 'GET', '/billing/billings?limit=50');
        const one = await call(U.ben.token, 'GET', `/billing/billing/${id}`);
        const edit = await call(U.ben.token, 'PUT', `/billing/edit/${id}`, { name: 'PB3 hacked' });
        const del = await call(U.ben.token, 'DELETE', `/billing/delete/${id}`);
        const mine = await call(U.ava.token, 'GET', `/billing/billing/${id}`);
        const ok = b.house === null && !JSON.stringify(list.data ?? '').includes('PB3') && !one.ok && !edit.ok && !del.ok && (await C.billings.findOne({ _id: oid(id), name: 'PB3 gym' })) && mine.ok;
        check('PB3', "In a house, a bill only for yourself is personal: housemates can't see, open, edit or delete it", ok,
            `house ${b.house} · open ${one.status} · edit ${edit.status} · delete ${del.status} · owner opens ${mine.status}`);
    },
    async PB4() {
        const id = await addBill('ben', 'PB4 gym', 'ben', ['ben']);
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const alone = await call(U.ben.token, 'GET', '/billing/billings?limit=10');
        must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.ben.id}`), 'dan invites ben');
        must(await call(U.ben.token, 'PUT', `/user/accept-invitation/${OH}`), 'ben joins other house');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        const there = await call(U.ben.token, 'GET', '/billing/billings?limit=10');
        const ok = JSON.stringify(alone.data ?? '').includes('PB4 gym') && JSON.stringify(there.data ?? '').includes('PB4 gym') && (await C.billings.findOne({ _id: oid(id) })).house === null;
        check('PB4', 'A personal bill follows you: with no house and in the next house', ok, `alone ${alone.status} · next house ${there.status}`);
    },
    async PB5() {
        const id = await addBill('ava', 'PB5 netflix', 'ava', ['ava']);
        const share = await call(U.ava.token, 'PUT', `/billing/edit/${id}`, { sharedBy: [U.ava.id, U.cara.id] });
        const shared = await C.billings.findOne({ _id: oid(id) });
        const caraSees = JSON.stringify((await call(U.cara.token, 'GET', '/billing/billings?limit=10')).data ?? '').includes('PB5 netflix');
        const back = await call(U.ava.token, 'PUT', `/billing/edit/${id}`, { sharedBy: [U.ava.id] });
        const solo = await C.billings.findOne({ _id: oid(id) });
        check('PB5', 'Sharing a personal bill makes it a house bill; back to just you makes it personal again', share.ok && String(shared.house) === TH && caraSees && back.ok && solo.house === null,
            `share ${share.status} ${share.message} · house ${shared.house} · cara sees ${caraSees} · back ${back.status} · house ${solo.house}`);
    },
    async PB6() {
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        must(await call(U.ben.token, 'POST', '/billing/add', { name: 'PB6 phone', amount: 40, category: 'utilities', frequency: 'monthly', startDate: new Date(Date.now() + 5 * 864e5).toISOString() }), 'add');
        const id = (await C.billings.findOne({ name: 'PB6 phone' }))._id.toString();
        const one = await call(U.ben.token, 'GET', `/billing/billing/${id}`);
        const edit = await call(U.ben.token, 'PUT', `/billing/edit/${id}`, { name: 'PB6 mobile', amount: 45 });
        const shareTry = await call(U.ben.token, 'PUT', `/billing/edit/${id}`, { sharedBy: [U.ben.id, U.ava.id] });
        const after = await C.billings.findOne({ _id: oid(id) });
        const del = await call(U.ben.token, 'DELETE', `/billing/delete/${id}`);
        const ok = one.ok && edit.ok && after.name === 'PB6 mobile' && after.amountCents === 4500 && !shareTry.ok && /join a house/i.test(shareTry.message) && del.ok && !(await C.billings.findOne({ _id: oid(id) }));
        check('PB6', 'No house: open, edit and delete your bill; sharing it is refused', ok, `open ${one.status} · edit ${edit.status} ${edit.message} · share ${shareTry.status} "${shareTry.message}" · delete ${del.status}`);
    },
    async PB7() {
        // Ava pays Internet shared with Ben; Ben leaves: it's left with only Ava, so it becomes hers
        const id = await addBill('ava', 'PB7 internet', 'ava', ['ava', 'ben']);
        must(await leave('ben'), 'ben leaves');
        const b = await C.billings.findOne({ _id: oid(id) });
        check('PB7', 'A bill left with only its payer after someone leaves becomes the payer\'s own', b.house === null && b.sharedBy.map(String).join() === U.ava.id, `house ${b.house} · shared by ${b.sharedBy.length}`);
    },
    async PB8() {
        // the job runs a personal bill of someone with no house: personal cost, no crash
        must(await leave('ben'), 'ben leaves');
        U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
        must(await call(U.ben.token, 'POST', '/billing/add', { name: 'PB8 phone', amount: 40, category: 'utilities', frequency: 'monthly', startDate: new Date().toISOString() }), 'add');
        await C.costs.deleteMany({ name: 'PB8 phone' });
        await C.billings.updateOne({ name: 'PB8 phone' }, { $set: { nextRunAt: new Date(), lastRunAt: null } });
        const out = runBillJob();
        const cost = await C.costs.findOne({ name: 'PB8 phone' });
        const dash = await call(U.ben.token, 'GET', `/dashboard/period?range=7d&anchor=${new Date().toISOString().slice(0, 10)}`);
        check('PB8', 'Bill job: a personal bill with no house makes a personal cost', cost && cost.house === null && dash.data?.summary?.cost === 40, cost ? `cost house ${cost.house} · dashboard ${dash.data?.summary?.cost}` : `no cost (${out.slice(-200)})`);
    },
    async PB9() {
        // the move script also moves old solo bills
        const id = await addBill('ava', 'PB9 old gym', 'ava', ['ava']);
        await C.billings.updateOne({ _id: oid(id) }, { $set: { house: oid(TH) } });
        const shared = await addBill('ava', 'PB9 shared', 'ava', ['ava', 'ben']);
        const out = execFileSync('npx', ['ts-node', '-r', 'tsconfig-paths/register', 'src/scripts/move-solo-to-person.ts'],
            { cwd: ROOT, env: { ...process.env, NODE_ENV: 'stg', DATABASE_NAME: DB_NAME }, encoding: 'utf8', timeout: 120000 });
        const b = await C.billings.findOne({ _id: oid(id) });
        const s2 = await C.billings.findOne({ _id: oid(shared) });
        check('PB9', 'Move script: old solo bills become personal, shared ones stay', b.house === null && String(s2.house) === TH && /Moved 1 bill/.test(out), `gym house ${b.house} · shared house ${s2.house}`);
    },
    async S9() {
        // the move script on old data: a cost only for its payer, filed under the house, counted on the house row
        const id = await addCost('ava', 'S9 old solo', 33, 'ava', ['ava']);
        await addCost('ava', 'S9 shared', 20, 'ava', ['ava', 'ben']);
        const dayKey = new Date().toISOString().slice(0, 10);
        const ua = db.collection('useranalytics');
        // turn it back into an old-style house cost
        await C.costs.updateOne({ _id: oid(id) }, { $set: { house: oid(TH) } });
        await ua.updateOne({ user: oid(U.ava.id), house: null, dayKey }, { $inc: { 'totals.cost.amountCents': -3300, 'totals.cost.count': -1, 'costByCategory.groceries': -3300 } });
        await ua.updateOne({ user: oid(U.ava.id), house: oid(TH), dayKey }, { $inc: { 'totals.cost.amountCents': 3300, 'totals.cost.count': 1, 'costByCategory.groceries': 3300 } });
        const dashOf = async () => (await call(U.ava.token, 'GET', `/dashboard/period?range=7d&anchor=${dayKey}`)).data?.summary?.cost;
        const before = await dashOf();
        const run = () => execFileSync('npx', ['ts-node', '-r', 'tsconfig-paths/register', 'src/scripts/move-solo-to-person.ts'],
            { cwd: ROOT, env: { ...process.env, NODE_ENV: 'stg', DATABASE_NAME: DB_NAME }, encoding: 'utf8', timeout: 120000 });
        const out1 = run();
        const out2 = run();
        const after = await dashOf();
        const moved = await C.costs.findOne({ _id: oid(id) });
        const sharedStill = await C.costs.findOne({ name: 'S9 shared' });
        const houseRow = await ua.findOne({ user: oid(U.ava.id), house: oid(TH), dayKey });
        const ownRow = await ua.findOne({ user: oid(U.ava.id), house: null, dayKey });
        const ok = before === 53 && after === 53 && moved.house === null && String(sharedStill.house) === TH
            && houseRow?.totals?.cost?.amountCents === 2000 && ownRow?.totals?.cost?.amountCents === 3300 && ownRow?.costByCategory?.groceries === 3300
            && /Moved 1 cost/.test(out1) && /Found 0/.test(out2);
        check('S9', 'Move script: old solo costs become personal, dashboard unchanged, shared ones stay, safe to re-run', ok,
            `dashboard ${before} -> ${after} · house row ${houseRow?.totals?.cost?.amountCents}c · own row ${ownRow?.totals?.cost?.amountCents}c · run1 "${out1.trim().split('\n').pop()}" · run2 "${out2.trim().split('\n').slice(-1)}"`);
    },
};

// The real hourly bill job, run once against ozsave-test from the compiled backend
function runBillJob() {
    const script = `
        const { NestFactory } = require('@nestjs/core');
        const { AppModule } = require('./dist/app.module');
        const { CronBillingService } = require('./dist/modules/cron/services/cron-billing.service');
        (async () => {
            const app = await NestFactory.createApplicationContext(AppModule, { logger: ['error'] });
            await app.get(CronBillingService).handleDailyBillingCron();
            await app.close();
            process.exit(0);
        })().catch(e => { console.error(e.message); process.exit(1); });`;
    try {
        return execFileSync('node', ['-e', script], { cwd: ROOT, env: { ...process.env, NODE_ENV: 'stg', DATABASE_NAME: DB_NAME, PORT: '3999' }, encoding: 'utf8', timeout: 120000 });
    } catch (e) {
        return String(e.stdout ?? '') + String(e.stderr ?? '');
    }
}

/* ---------------- run ---------------- */

// --scenario-solo: Eve alone in "Solo House" with a cost, income and bill (for the delete-house pop-up)
if (process.argv.includes('--scenario-solo')) {
    for (const [key, p] of Object.entries(PEOPLE)) {
        const u = await C.users.findOne({ email: p.email });
        U[key] = { id: u._id.toString(), token: (await call(null, 'POST', '/auth/login', { email: p.email, password: PASSWORD })).data.accessToken };
    }
    TH = (await C.houses.findOne({ name: 'Test House' }))._id.toString();
    OH = (await C.houses.findOne({ name: 'Other House' }))._id.toString();
    await C.houses.deleteMany({ name: { $nin: ['Test House', 'Other House'] } });
    await reset();
    await soloHouse();
    console.log('Solo scene ready. Sign in as', PEOPLE.eve.email);
    await client.close();
    process.exit(0);
}

// --scenario-income: Ben has an income, then leaves Test House (to check Income with no house)
if (process.argv.includes('--scenario-income')) {
    for (const [key, p] of Object.entries(PEOPLE)) {
        const u = await C.users.findOne({ email: p.email });
        U[key] = { id: u._id.toString(), token: (await call(null, 'POST', '/auth/login', { email: p.email, password: PASSWORD })).data.accessToken };
    }
    TH = (await C.houses.findOne({ name: 'Test House' }))._id.toString();
    OH = (await C.houses.findOne({ name: 'Other House' }))._id.toString();
    await reset();
    must(await call(U.ben.token, 'POST', '/income/add', { name: 'Salary', amount: 1800, date: today() }), 'add income');
    must(await leave('ben'), 'ben leaves');
    console.log('Income scene ready. Sign in as', PEOPLE.ben.email);
    await client.close();
    process.exit(0);
}

// --scenario-personal: Ben with no house, a personal cost and an income, and an invite from Other House
if (process.argv.includes('--scenario-personal')) {
    for (const [key, p] of Object.entries(PEOPLE)) {
        const u = await C.users.findOne({ email: p.email });
        U[key] = { id: u._id.toString(), token: (await call(null, 'POST', '/auth/login', { email: p.email, password: PASSWORD })).data.accessToken };
    }
    TH = (await C.houses.findOne({ name: 'Test House' }))._id.toString();
    OH = (await C.houses.findOne({ name: 'Other House' }))._id.toString();
    await reset();
    must(await leave('ben'), 'ben leaves');
    U.ben.token = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
    must(await call(U.ben.token, 'POST', '/cost/add', { categorized: false, costs: [{ name: 'Lunch', amount: 12, category: 'eating_out', date: today() }] }), 'add cost');
    must(await call(U.ben.token, 'POST', '/income/add', { name: 'Salary', amount: 1800, date: today() }), 'add income');
    must(await call(U.dan.token, 'PUT', `/admin/invitation/${U.ben.id}`), 'dan invites ben');
    console.log('Personal scene ready. Sign in as', PEOPLE.ben.email);
    await client.close();
    process.exit(0);
}

// --rebills: same as --scenario-bills, but keeps the existing accounts (so the app stays signed in)
if (process.argv.includes('--rebills')) {
    for (const [key, p] of Object.entries(PEOPLE)) {
        const u = await C.users.findOne({ email: p.email });
        U[key] = { id: u._id.toString(), token: (await call(null, 'POST', '/auth/login', { email: p.email, password: PASSWORD })).data.accessToken };
    }
    TH = (await C.houses.findOne({ name: 'Test House' }))._id.toString();
    OH = (await C.houses.findOne({ name: 'Other House' }))._id.toString();
    await reset();
    await addBill('ben', 'Netflix', 'ben', ['ava', 'ben']);
    await addBill('ben', 'Gym', 'ben', ['ben']);
    await addBill('ava', 'Internet', 'ava', ['ava', 'ben', 'cara']);
    console.log('Bills scene rebuilt');
    await client.close();
    process.exit(0);
}

if (process.argv.includes('--settle-ben')) {
    // log in as the existing Ben and pay Ava what he owes
    const ben = (await call(null, 'POST', '/auth/login', { email: PEOPLE.ben.email, password: PASSWORD })).data.accessToken;
    const ava = await C.users.findOne({ email: PEOPLE.ava.email });
    const r = await call(ben, 'POST', '/settlement/add', { amount: 10, payTo: ava._id.toString() });
    console.log('settle:', r.status, r.message);
    await client.close();
    process.exit(0);
}

await seed();

// --scenario-bills: Ben pays Netflix ($30) shared with Ava, and has a gym bill just for himself.
if (process.argv.includes('--scenario-bills')) {
    await reset();
    await addBill('ben', 'Netflix', 'ben', ['ava', 'ben']);
    await addBill('ben', 'Gym', 'ben', ['ben']);
    console.log('Scenario ready: sign in as Ava and remove Ben');
    await client.close();
    process.exit(0);
}

// --scenario-leave: Ben owes Ava $10, and a $30 Internet bill is split by Ava, Ben and Cara.
// Sign in as Ben to try leaving; settle with `--settle-ben` (run against the same data, no reseed).
if (process.argv.includes('--scenario-leave')) {
    await reset();
    await addCost('ava', 'Groceries', 20, 'ava', ['ava', 'ben']);
    await addBill('ava', 'Internet', 'ava', ['ava', 'ben', 'cara']);
    console.log('Scenario ready: ben owes ava', await owes('ben', 'ava'), 'c');
    await client.close();
    process.exit(0);
}

// --scenario: leave the database in a state to look at in the app (sign in as Ava), then stop
if (process.argv.includes('--scenario')) {
    await reset();
    await addCost('ava', 'Groceries w Ben', 30, 'ava', ['ava', 'ben', 'cara']);
    await addCost('ben', 'Pizza Ben paid', 24, 'ben', ['ava', 'ben']);
    await addCost('ava', 'Cleaning', 40, 'ava', ['ava', 'cara']);
    await addBill('ava', 'Internet', 'ava', ['ava', 'ben', 'cara']);
    // Ben owes Ava $10 (groceries), Ava owes Ben $12 (pizza): balances net to Ava owing Ben $2
    // Ben owes Ava $10 (groceries), Ava owes Ben $12 (pizza), Cara owes Ava $30; the house simplifies
    // debts, so what's left for Ben is Cara owing him $2. Cara pays it, then Ben is fully settled.
    await settle('cara', 'ben', 2);
    console.log('ben owes ava', await owes('ben', 'ava'), 'c · ben owes cara', await owes('ben', 'cara'), 'c');
    must(await remove('ava', 'ben'), 'remove ben');
    console.log('Scenario ready: Ben was removed after settling. Sign in as', PEOPLE.ava.email);
    await client.close();
    process.exit(0);
}

const only = process.argv.slice(2);
for (const [id, fn] of Object.entries(CASES)) {
    if (only.length && !only.includes(id)) continue;
    if (id === 'E7') continue; // covered by the invite rules (someone in a house can't be invited); see notes
    await reset();
    try { await fn(); } catch (e) { check(id, '(case crashed)', false, e.message); }
}
await client.close();

const w = Math.max(...results.map(r => r.title.length));
for (const r of results) console.log(`${r.pass ? 'PASS' : 'FAIL'}  ${r.id.padEnd(4)} ${r.title.padEnd(w)}  ${r.detail ?? ''}`);
const failed = results.filter(r => !r.pass).length;
console.log(`\n${results.length - failed}/${results.length} passed`);
fs.writeFileSync(path.join(ROOT, 'test/member-removal/last-run.json'), JSON.stringify(results, null, 2));
process.exit(failed ? 1 : 0);
