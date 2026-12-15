// test/seed-test-accounts.mjs
//
// TEST ONLY. Makes three dummy accounts on the test database for trying the app on a simulator:
// Ava Tester (admin), Ben Tester and Cara Tester, all in "Tester House", with
//   costs   Groceries $90  Ava paid, split Ava/Ben/Cara      (3-way)
//           Takeaway  $40  Ben paid, split Ben/Cara          (2-way)
//           Netflix   $24  last month's charge of Ben's bill, split 3-way
//   bills   Netflix   $24  Ben pays,  split Ava/Ben/Cara     (3-way, the leaver pays)
//           Internet  $90  Ava pays,  split Ava/Ben/Cara     (3-way, someone else pays)
//           Gym       $40  Cara pays, split Cara/Ben         (2-way)
//           Spotify   $12  Ava pays,  split only with Ben    (blocks Ben leaving until changed)
//           Phone     $30  Ben pays,  just for Ben           (his own bill)
// so Ben owes Ava, Cara owes Ben and Ava, and Ben's "Before you can leave" checklist has every step.
// Run with the test server up:   yarn start:test      then   node test/seed-test-accounts.mjs
// Re-running wipes and rebuilds them. Emails and password are in test/test-accounts.local.json
// (kept out of git). Only ever touches the ozsave-test database.
import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient } = require('mongodb');

const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const CRED_FILE = path.join(HERE, 'test-accounts.local.json');

function readEnv(file) {
    const out = {};
    for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
        const i = line.indexOf('=');
        if (i < 1 || line.trim().startsWith('#')) continue;
        out[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
    }
    return out;
}

// One password for all of them, made once and kept in the local file
const PEOPLE = [
    { key: 'ava', name: 'Ava Tester', email: 'ava.tester@example.com' },
    { key: 'ben', name: 'Ben Tester', email: 'ben.tester@example.com' },
    { key: 'cara', name: 'Cara Tester', email: 'cara.tester@example.com' },
];
const OLD_EMAILS = ['tess.tester@example.com', 'max.tester@example.com'];
function credentials() {
    const prev = fs.existsSync(CRED_FILE) ? JSON.parse(fs.readFileSync(CRED_FILE, 'utf8')) : null;
    const password = prev?.accounts?.[0]?.password ?? 'Test-' + crypto.randomBytes(4).toString('hex');
    const creds = {
        note: 'Dummy accounts for the local test server only (yarn start:test). Not real people. Kept out of git.',
        accounts: PEOPLE.map(p => ({ ...p, password })),
    };
    fs.writeFileSync(CRED_FILE, JSON.stringify(creds, null, 2) + '\n');
    return creds;
}

async function call(token, method, url, body) {
    const res = await fetch(API + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = {};
    try { json = await res.json(); } catch { }
    if (res.status >= 400) throw new Error(`${method} ${url}: ${res.status} ${json.message ?? ''}`);
    return json.data;
}

const env = readEnv(path.join(ROOT, '.env.stg'));
const client = new MongoClient(env.DATABASE_HOST);
await client.connect();
const db = client.db('ozsave-test');
if (db.databaseName !== 'ozsave-test') throw new Error('Refusing to run outside ozsave-test');

try {
    // The test server must be up with test sign-in on
    const probe = await fetch(API + '/auth/test-login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }).catch(() => null);
    if (!probe || probe.status === 404) throw new Error('Start the test server first: yarn start:test');

    const { accounts } = credentials();
    const emails = [...accounts.map(a => a.email), ...OLD_EMAILS];

    // Wipe earlier copies and anything they made
    const old = await db.collection('users').find({ email: { $in: emails } }).toArray();
    const ids = old.map(u => u._id);
    const houses = (await db.collection('houses').find({ members: { $in: ids } }).toArray())
        .filter(h => h.members.every(m => ids.some(i => i.equals(m))))
        .map(h => h._id);
    for (const col of ['costs', 'billings', 'balances', 'settlements', 'incomes', 'pays', 'useranalytics', 'housejoinrequests']) {
        await db.collection(col).deleteMany({ $or: [{ house: { $in: houses } }, { user: { $in: ids } }, { paidBy: { $in: ids } }, { payTo: { $in: ids } }, { userId: { $in: ids } }] });
    }
    await db.collection('houses').deleteMany({ _id: { $in: houses } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
    await db.collection('testlogins').deleteMany({ email: { $in: emails } });

    // Accounts, and their test passwords in the separate testlogins collection
    const now = new Date();
    const U = {};
    for (const a of accounts) {
        const { insertedId } = await db.collection('users').insertOne({
            name: a.name, email: a.email, role: 'user', imageUrl: null, house: null, houseInvitations: [],
            tokenVersion: 0, pushTokens: [], notificationsEnabled: true, createdAt: now, updatedAt: now,
        });
        const salt = crypto.randomBytes(16).toString('hex');
        const hash = crypto.scryptSync(a.password, salt, 64).toString('hex');
        await db.collection('testlogins').insertOne({ email: a.email, salt, hash, createdAt: now });
        U[a.key] = { id: insertedId.toString(), ...a };
    }
    const signIn = async (k) => { U[k].token = (await call(null, 'POST', '/auth/test-login', { email: U[k].email, password: U[k].password })).accessToken; };
    for (const k of Object.keys(U)) await signIn(k);

    // Ava makes the house, Ben and Cara join with its code
    await call(U.ava.token, 'POST', '/house/create', { name: 'Tester House' });
    await signIn('ava'); // her token now carries the house and admin role
    const { code } = await call(U.ava.token, 'GET', '/house/code');
    for (const k of ['ben', 'cara']) {
        await call(U[k].token, 'POST', '/house/join-request', { code });
        const req = (await call(U.ava.token, 'GET', '/house/requests'))[0];
        await call(U.ava.token, 'PUT', `/house/requests/${req._id}/approve`);
        await signIn(k);
    }

    const { ava, ben, cara } = U;
    const cost = (by, name, amount, paidBy, sharedBy, date = now) => call(by.token, 'POST', '/cost/add', {
        categorized: false,
        costs: [{ name, amount, category: 'groceries', paidBy: paidBy.id, sharedBy: sharedBy.map(x => x.id), date: date.toISOString() }],
    });
    await cost(ava, 'Groceries', 90, ava, [ava, ben, cara]);
    await cost(ben, 'Takeaway', 40, ben, [ben, cara]);
    await cost(ben, 'Netflix', 24, ben, [ava, ben, cara], new Date(Date.now() - 30 * 864e5));

    const start = new Date(Date.now() + 5 * 864e5).toISOString();
    const bill = (by, name, amount, paidBy, sharedBy) => call(by.token, 'POST', '/billing/add', {
        name, amount, category: 'utilities', frequency: 'monthly', startDate: start, paidBy: paidBy.id, sharedBy: sharedBy.map(x => x.id),
    });
    await bill(ben, 'Netflix', 24, ben, [ava, ben, cara]);
    await bill(ava, 'Internet', 90, ava, [ava, ben, cara]);
    await bill(cara, 'Gym', 40, cara, [cara, ben]);
    await bill(ava, 'Spotify', 12, ava, [ben]);
    await bill(ben, 'Phone', 30, ben, [ben]);

    console.log('Ready: Ava Tester (admin), Ben Tester and Cara Tester in "Tester House".');
    console.log('Their emails and password are in test/test-accounts.local.json');
} finally {
    await client.close();
}
