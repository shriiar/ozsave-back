// Dashboard "Bills": what a month says was paid comes from the costs bills made, and what's due from the bills.
//   yarn start:test                    (server under test: port 3001, ozsave-test)
//   node test/bills-paid/run.mjs       (TEST_API=http://localhost:<port>/api for another port)
// Uses its own fake house of two (@example.com) and removes it at the end. Refuses any database but ozsave-test.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';
import { makeTestLogin } from '../_login.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');
const { DateTime } = require('luxon');
const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const TZ = 'Australia/Melbourne';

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

const RUN = `bp${Date.now().toString(36)}`;
const now = new Date();
const A = new ObjectId(), B = new ObjectId(), HOUSE = new ObjectId(), OLD_HOUSE = new ObjectId();
let pass = 0, fail = 0;
const check = (what, got, want) => {
    const ok = JSON.stringify(got) === JSON.stringify(want);
    ok ? pass++ : fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${what}${ok ? '' : `\n        got  ${JSON.stringify(got)}\n        want ${JSON.stringify(want)}`}`);
};

try {
    const person = (_id, n) => ({ _id, name: `${n} BillsPaid`, email: `${RUN}.${n.toLowerCase()}@example.com`, role: 'user', house: HOUSE, houseInvitations: [], pushTokens: [], imageUrl: null, notificationsEnabled: false, tokenVersion: 0, createdAt: now, updatedAt: now });
    await db.collection('users').insertMany([person(A, 'A'), person(B, 'B')]);
    await db.collection('houses').insertOne({ _id: HOUSE, name: 'Bills Paid House', admin: A, members: [A, B], memberInvitations: [], code: RUN.toUpperCase(), createdAt: now, updatedAt: now });

    // Months counted from today, so this keeps working whenever it's run
    const today = DateTime.now().setZone(TZ).startOf('day');
    const m0 = today.startOf('month'), m1 = m0.minus({ months: 1 }), m2 = m0.minus({ months: 2 });
    const key = (d) => d.toFormat('yyyy-LL-dd');
    const on = (m, day) => m.set({ day });

    const bills = [], costs = [];
    const bill = (name, cents, o) => {
        const b = { _id: new ObjectId(), name, amountCents: cents, category: 'utilities', frequency: 'monthly', startDate: m2.toJSDate(), anchorDayOfMonth: 1, anchorMonth: null, nextRunAt: m0.plus({ months: 1 }).toJSDate(), lastRunAt: null, endDate: null, isActive: true, paidBy: A, sharedBy: [A], files: [], notes: null, addedBy: A, updatedBy: A, house: null, createdAt: now, updatedAt: now, ...o };
        bills.push(b);
        return b;
    };
    const paid = (b, date, o = {}) => costs.push({ _id: new ObjectId(), name: b.name, amountCents: b.amountCents, category: b.category, date: date.toJSDate(), paidBy: b.paidBy, sharedBy: b.sharedBy, files: [], notes: null, addedBy: A, updatedBy: A, house: b.house, billing: b._id, createdAt: now, updatedAt: now, ...o });

    // Paid every month; its price went up this month
    const power = bill('Power', 10000, { lastRunAt: m0.toJSDate() });
    paid(power, on(m2, 5), { amountCents: 8000 }); paid(power, on(m1, 5), { amountCents: 9000 }); paid(power, m0);
    // Shared two ways in the house
    const net = bill('Internet', 6001, { house: HOUSE, sharedBy: [A, B], lastRunAt: on(m1, 9).toJSDate() });
    paid(net, on(m1, 9));
    // Weekly, only started late last month
    const clean = bill('Cleaner', 2500, { frequency: 'weekly', startDate: on(m1, 20).toJSDate(), lastRunAt: on(m1, 27).toJSDate(), nextRunAt: m0.plus({ months: 2 }).toJSDate() });
    paid(clean, on(m1, 20)); paid(clean, on(m1, 27));
    // Paused since, and deleted since: what they paid still happened
    const gym = bill('Gym', 4000, { isActive: false, lastRunAt: on(m1, 3).toJSDate() });
    paid(gym, on(m1, 3));
    const gone = bill('Old phone', 3000, {}); bills.pop();
    paid(gone, on(m1, 4));
    // Edges of the month
    const edge = bill('Edge', 100, { lastRunAt: m0.toJSDate() });
    paid(edge, m1); paid(edge, m0.minus({ days: 1 }));
    // None of these are bills you paid a share of
    const bOnly = bill('For B', 7700, { house: HOUSE, sharedBy: [B], lastRunAt: on(m1, 6).toJSDate() });
    paid(bOnly, on(m1, 6));
    costs.push({ ...costs[0], _id: new ObjectId(), name: 'Power', date: on(m1, 8).toJSDate(), billing: null });
    paid(net, on(m1, 10), { house: OLD_HOUSE, name: 'Left house' });
    // Its payment was deleted from costs
    bill('Deleted pay', 5500, { lastRunAt: on(m1, 12).toJSDate() });
    // Still due this month (the last day)
    const last = m0.endOf('month').startOf('day');
    bill('Rent', 20000, { house: HOUSE, sharedBy: [A, B], nextRunAt: last.toJSDate() });

    await db.collection('billings').insertMany(bills);
    await db.collection('costs').insertMany(costs);

    const token = (await makeTestLogin(env, db.collection('users'))(`${RUN}.a@example.com`)).data.accessToken;
    const month = async (anchor) => {
        const r = await fetch(`${API}/dashboard/period?range=30d&anchor=${key(anchor)}`, { headers: { Authorization: `Bearer ${token}` } });
        const j = await r.json();
        if (r.status !== 200) throw new Error(`${r.status} ${j.message}`);
        return j.data.billingSavingsPlanner;
    };
    const list = (rows) => rows.map((b) => `${b.name} ${b.date} ${b.amount}`).sort();
    const [p0, p1, p2] = await Promise.all([month(today), month(m0.minus({ days: 1 })), month(m1.minus({ days: 1 }))]);

    check('two months ago: at the price paid then, nothing from before a bill started', list(p2.bills.ran), [`Power ${key(on(m2, 5))} 80`]);
    check('last month: every payment, your share, paused and deleted bills included', list(p1.bills.ran), [
        `Cleaner ${key(on(m1, 20))} 25`, `Cleaner ${key(on(m1, 27))} 25`, `Edge ${key(m1)} 1`, `Edge ${key(m0.minus({ days: 1 }))} 1`,
        `Gym ${key(on(m1, 3))} 40`, `Internet ${key(on(m1, 9))} 30.01`, `Old phone ${key(on(m1, 4))} 30`, `Power ${key(on(m1, 5))} 90`,
    ].sort());
    check('last month: totals', p1.totals, { ran: 242.01, upcoming: 0, total: 242.01 });
    check('this month: paid', list(p0.bills.ran), [`Power ${key(m0)} 100`]);
    check('this month: still due', list(p0.bills.upcoming), [`Rent ${key(last)} 100`]);
    check('this month: totals', p0.totals, { ran: 100, upcoming: 100, total: 200 });
    check('each row keeps the fields the app reads', Object.keys(p0.bills.ran[0] ?? {}).sort(), ['amount', 'amountCents', 'category', 'date', 'frequency', 'name', 'status', 'totalAmount']);
    check('repeats shown for a paused bill, blank for a deleted one', ['Gym', 'Old phone'].map((n) => p1.bills.ran.find((b) => b.name === n)?.frequency), ['monthly', '']);
} finally {
    const mine = { $in: [A, B] };
    await db.collection('costs').deleteMany({ addedBy: mine });
    await db.collection('billings').deleteMany({ addedBy: mine });
    await db.collection('useranalytics').deleteMany({ user: mine });
    await db.collection('houses').deleteMany({ _id: HOUSE });
    await db.collection('users').deleteMany({ _id: mine });
    await client.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
