// test/seed-test-accounts.mjs
//
// TEST ONLY. Makes two dummy accounts on the test database for trying the app on a simulator:
//   Tess Tester (admin) and Max Tester, both in "Tester House", with
//   - a $60 grocery cost Tess paid, split with Max (Max owes Tess $30)
//   - a running "Streaming" bill Tess pays, split only with Max
// so the "Before you can leave" checklist has something to show for both of them.
// Run with the test server up:   yarn start:test      then   node test/seed-test-accounts.mjs
// Re-running wipes and rebuilds them. Emails and passwords are in test/test-accounts.local.json
// (made on the first run, kept out of git). Only ever touches the ozsave-test database.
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

// Same password for both, made once and kept in the local file
function credentials() {
    if (fs.existsSync(CRED_FILE)) return JSON.parse(fs.readFileSync(CRED_FILE, 'utf8'));
    const password = 'Test-' + crypto.randomBytes(4).toString('hex');
    const creds = {
        note: 'Dummy accounts for the local test server only (yarn start:test). Not real people. Kept out of git.',
        accounts: [
            { key: 'tess', name: 'Tess Tester', email: 'tess.tester@example.com', password },
            { key: 'max', name: 'Max Tester', email: 'max.tester@example.com', password },
        ],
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
    const emails = accounts.map(a => a.email);

    // Wipe earlier copies and anything they made
    const old = await db.collection('users').find({ email: { $in: emails } }).toArray();
    const ids = old.map(u => u._id);
    const houses = (await db.collection('houses').find({ members: { $in: ids } }).toArray())
        .filter(h => h.members.every(m => ids.some(i => i.equals(m))))
        .map(h => h._id);
    for (const col of ['costs', 'billings', 'balances', 'settlements', 'incomes', 'useranalytics', 'housejoinrequests']) {
        await db.collection(col).deleteMany({ $or: [{ house: { $in: houses } }, { user: { $in: ids } }, { paidBy: { $in: ids } }] });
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
    await signIn('tess');
    await signIn('max');

    // Tess makes the house, Max joins with its code
    await call(U.tess.token, 'POST', '/house/create', { name: 'Tester House' });
    await signIn('tess'); // her token now carries the house and admin role
    const { code } = await call(U.tess.token, 'GET', '/house/code');
    await call(U.max.token, 'POST', '/house/join-request', { code });
    const req = (await call(U.tess.token, 'GET', '/house/requests'))[0];
    await call(U.tess.token, 'PUT', `/house/requests/${req._id}/approve`);
    await signIn('max');

    // Something to settle, and a bill only Max shares
    await call(U.tess.token, 'POST', '/cost/add', {
        categorized: false,
        costs: [{ name: 'Groceries', amount: 60, category: 'groceries', paidBy: U.tess.id, sharedBy: [U.tess.id, U.max.id], date: now.toISOString() }],
    });
    await call(U.tess.token, 'POST', '/billing/add', {
        name: 'Streaming', amount: 20, category: 'utilities', frequency: 'monthly',
        startDate: new Date(Date.now() + 5 * 864e5).toISOString(), paidBy: U.tess.id, sharedBy: [U.max.id],
    });

    console.log('Ready: Tess Tester (admin) and Max Tester in "Tester House".');
    console.log('Max owes Tess $30, and the Streaming bill is split only with Max.');
    console.log('Their emails and password are in test/test-accounts.local.json');
} finally {
    await client.close();
}
