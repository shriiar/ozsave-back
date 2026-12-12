// Forgot-password tests against a local server on the test database.
//   NODE_ENV=stg PORT=3001 DATABASE_NAME=ozsave-test npx nest start > LOG 2>&1     (server under test)
//   SERVER_LOG=LOG node test/password-reset/run.mjs
// Uses one throwaway account (pwreset.test@example.com). example.com mail isn't sent; the server logs it,
// and the code is read from that log.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient } = require('mongodb');
const bcrypt = require('bcrypt');

const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const LOG = process.env.SERVER_LOG;
if (!LOG) throw new Error('Set SERVER_LOG to the test server log file');
const EMAIL = 'pwreset.test@example.com';
const OLD = 'Aa123456';
const NEW = 'Bb654321';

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
const users = db.collection('users');
const resets = db.collection('passwordresets');

async function call(method, url, body) {
    const res = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let json = {};
    try { json = await res.json(); } catch { }
    return { status: res.status, data: json.data, message: json.message ?? '' };
}
function lastCode() {
    const lines = fs.readFileSync(LOG, 'utf8').split('\n').filter((l) => l.includes(`to=${EMAIL}`) && l.includes('reset code'));
    const m = lines.at(-1)?.match(/subject=(\d{6}) is your OzSave reset code/);
    return m?.[1];
}

let pass = 0, fail = 0;
function check(name, ok, info = '') {
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
}

// fresh account, verified, old password
await users.deleteMany({ email: EMAIL });
await resets.deleteMany({});
const now = new Date();
const { insertedId: uid } = await users.insertOne({
    name: 'Reset Tester', email: EMAIL, password: await bcrypt.hash(OLD, 10), role: 'user',
    house: null, houseInvitations: [], isVerified: false, createdAt: now, updatedAt: now,
});

// R1 unknown email: same answer, nothing stored
let r = await call('POST', '/verification/password/forgot', { email: 'nobody.here@example.com' });
check('R1 unknown email answers the same', r.status < 300 && /If an account/.test(r.data?.message ?? r.message), `${r.status} ${r.data?.message}`);

// R2 known email: code sent (logged), stored hashed
r = await call('POST', '/verification/password/forgot', { email: EMAIL.toUpperCase() });
const code1 = lastCode();
const doc = await resets.findOne({ user: uid });
check('R2 code sent, stored hashed, 60s wait returned', r.status < 300 && !!code1 && doc && doc.code !== code1 && r.data?.resendInSeconds === 60, `${r.status} code=${code1 ? 'yes' : 'no'}`);

// R3 asking again at once is refused
r = await call('POST', '/verification/password/forgot', { email: EMAIL });
check('R3 second request within 60s refused', r.status === 429 && /Wait \d+ seconds/.test(r.message), `${r.status} ${r.message}`);

// R4 wrong code uses a try
const wrong = code1 === '111111' ? '222222' : '111111';
r = await call('PUT', '/verification/password/check', { email: EMAIL, code: wrong });
check('R4 wrong code says tries left', r.status === 400 && /4 tries left/.test(r.message), r.message);

// R5 right code checks out (and doesn't use it up)
r = await call('PUT', '/verification/password/check', { email: EMAIL, code: code1 });
check('R5 right code passes check', r.status < 300, `${r.status} ${r.message}`);

// R6 weak password refused
r = await call('PUT', '/verification/password/reset', { email: EMAIL, code: code1, password: 'abc' });
check('R6 weak password refused', r.status === 400, `${r.status} ${JSON.stringify(r.message).slice(0, 90)}`);

// R7 reset works: token back, password changed, verified, code gone
r = await call('PUT', '/verification/password/reset', { email: EMAIL, code: code1, password: NEW });
const after = await users.findOne({ _id: uid });
const gone = !(await resets.findOne({ user: uid }));
check('R7 reset signs in, changes password, marks verified, clears code',
    r.status < 300 && !!r.data?.accessToken && await bcrypt.compare(NEW, after.password) && after.isVerified === true && gone, `${r.status}`);

// R8 log in with the new password, not the old
const okNew = await call('POST', '/auth/login', { email: EMAIL, password: NEW });
const okOld = await call('POST', '/auth/login', { email: EMAIL, password: OLD });
check('R8 new password logs in, old one doesn\'t', okNew.status < 300 && okOld.status === 401, `${okNew.status}/${okOld.status}`);

// R9 used code can't be used again
r = await call('PUT', '/verification/password/reset', { email: EMAIL, code: code1, password: OLD });
check('R9 used code rejected', r.status === 400 && /expired/.test(r.message), r.message);

// R10 five wrong tries throw the code away (skip the 60s wait by backdating)
await resets.deleteMany({ user: uid });
await call('POST', '/verification/password/forgot', { email: EMAIL });
const code2 = lastCode();
const bad = code2 === '111111' ? '222222' : '111111';
let last;
for (let i = 0; i < 5; i++) last = await call('PUT', '/verification/password/check', { email: EMAIL, code: bad });
const afterRight = await call('PUT', '/verification/password/check', { email: EMAIL, code: code2 });
check('R10 5 wrong tries ends the code', /Too many/.test(last.message) && afterRight.status === 400, `${last.message} | ${afterRight.message}`);

// R11 expired code rejected
await resets.deleteMany({ user: uid });
await call('POST', '/verification/password/forgot', { email: EMAIL });
const code3 = lastCode();
await resets.updateOne({ user: uid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
r = await call('PUT', '/verification/password/check', { email: EMAIL, code: code3 });
check('R11 expired code rejected', r.status === 400 && /expired/.test(r.message), r.message);

// R12 after the wait, a new code can be sent
await resets.updateOne({ user: uid }, { $set: { sentAt: new Date(Date.now() - 61000), expiresAt: new Date(Date.now() + 60000) } });
r = await call('POST', '/verification/password/forgot', { email: EMAIL });
check('R12 new code allowed after 60s', r.status < 300 && lastCode() !== undefined, `${r.status}`);

await resets.deleteMany({ user: uid });
await users.deleteOne({ _id: uid });
await client.close();
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
