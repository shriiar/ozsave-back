// Sign-up code limit tests against a local server on the test database.
//   NODE_ENV=stg PORT=3001 DATABASE_NAME=ozsave-test npx nest start > LOG 2>&1     (server under test)
//   SERVER_LOG=LOG node test/signup-code/run.mjs
// Signs up a throwaway @example.com account; that mail isn't sent, the server logs it and the code is read
// from the log. The account is removed at the end.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient } = require('mongodb');

const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const LOG = process.env.SERVER_LOG;
if (!LOG) throw new Error('Set SERVER_LOG to the test server log file');
const EMAIL = 'signup.limits@example.com';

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
const codes = db.collection('verifications');

async function call(method, url, body) {
    const res = await fetch(API + url, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
    let json = {};
    try { json = await res.json(); } catch { }
    return { status: res.status, data: json.data, message: json.message ?? '' };
}
function lastCode() {
    const lines = fs.readFileSync(LOG, 'utf8').split('\n').filter((l) => l.includes(`to=${EMAIL}`));
    return lines.at(-1)?.match(/subject=(\d{6}) is your OzSave code/)?.[1];
}
const wrong = (c) => String((Number(c) + 1) % 1_000_000).padStart(6, '0');
// pretend the last code went out long enough ago
const age = (ms) => codes.updateOne({ user: uid }, { $set: { sentAt: new Date(Date.now() - ms) } });

let pass = 0, fail = 0;
function check(name, ok, info = '') {
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
}

async function cleanup() {
    const u = await users.findOne({ email: EMAIL });
    if (!u) return;
    await codes.deleteMany({ user: u._id });
    await db.collection('useranalytics').deleteMany({ user: u._id });
    await users.deleteOne({ _id: u._id });
}

await cleanup();
let uid;
try {
    // S1 sign up: code sent, stored hashed with its send time
    let r = await call('POST', '/auth/signUp', { name: 'Limit Tester', email: EMAIL, password: 'Aa123456' });
    uid = (await users.findOne({ email: EMAIL }))?._id;
    const code1 = lastCode();
    let doc = await codes.findOne({ user: uid });
    check('S1 sign-up sends a code, stored hashed with sentAt', r.status < 300 && !!code1 && doc && doc.code !== code1 && !!doc.sentAt && doc.attempts === 0, `${r.status} ${r.message}`);

    // S2 resend straight away is refused with the wait
    r = await call('POST', '/verification/resend', { email: EMAIL });
    check('S2 resend within 60s refused with the wait', r.status === 429 && /Wait \d+ seconds/.test(r.message), `${r.status} ${r.message}`);

    // S3 wrong code counts down tries
    r = await call('PUT', '/verification/verify', { email: EMAIL, code: wrong(code1) });
    check('S3 wrong code says 4 tries left', r.status === 400 && /4 tries left/.test(r.message), `${r.status} ${r.message}`);

    // S4 five wrong tries end the code, even the right one then fails
    for (let i = 0; i < 4; i++) r = await call('PUT', '/verification/verify', { email: EMAIL, code: wrong(code1) });
    const r2 = await call('PUT', '/verification/verify', { email: EMAIL, code: code1 });
    check('S4 5 wrong tries end the code; right code then refused', /Too many wrong tries/.test(r.message) && /Too many wrong tries/.test(r2.message), `${r.message} | ${r2.message}`);

    // S5 after the wait a new code comes, tries reset
    await age(61_000);
    r = await call('POST', '/verification/resend', { email: EMAIL });
    const code2 = lastCode();
    doc = await codes.findOne({ user: uid });
    check('S5 resend after 60s: new code, tries reset', r.status < 300 && code2 && code2 !== code1 && doc.attempts === 0 && r.data?.resendInSeconds === 60, `${r.status} ${r.message}`);

    // S6 the old code doesn't work any more
    r = await call('PUT', '/verification/verify', { email: EMAIL, code: code1 === code2 ? wrong(code2) : code1 });
    check('S6 old code refused', r.status === 400, `${r.status} ${r.message}`);

    // S7 expired code refused
    await codes.updateOne({ user: uid }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    r = await call('PUT', '/verification/verify', { email: EMAIL, code: code2 });
    check('S7 expired code refused', r.status === 400 && /expired/.test(r.message), `${r.status} ${r.message}`);

    // S8 at most 5 codes an hour (sign-up's code + 4 resends so far would be 5)
    let lastR;
    for (let i = 0; i < 5; i++) { await age(61_000); lastR = await call('POST', '/verification/resend', { email: EMAIL }); }
    doc = await codes.findOne({ user: uid });
    check('S8 6th code in an hour refused', lastR.status === 429 && /Too many codes sent/.test(lastR.message) && doc.recentSends.length === 5, `${lastR.status} ${lastR.message} sends=${doc.recentSends.length}`);

    // S9 an hour later it works again
    await codes.updateOne({ user: uid }, { $set: { recentSends: doc.recentSends.map((d) => new Date(new Date(d).getTime() - 3_600_000)), sentAt: new Date(Date.now() - 3_600_000) } });
    r = await call('POST', '/verification/resend', { email: EMAIL.toUpperCase() });
    const code3 = lastCode();
    check('S9 after an hour a code is sent again (email any case)', r.status < 300 && !!code3, `${r.status} ${r.message}`);

    // S10 right code verifies (email any case) and signs in
    r = await call('PUT', '/verification/verify', { email: ` ${EMAIL.toUpperCase()} `, code: code3 });
    const u = await users.findOne({ _id: uid });
    check('S10 right code verifies and returns a token', r.status < 300 && !!r.data?.accessToken && u.isVerified === true && !(await codes.findOne({ user: uid })), `${r.status} ${r.message}`);

    // S11 verified accounts can't ask for codes
    r = await call('POST', '/verification/resend', { email: EMAIL });
    check('S11 resend for a verified account refused', r.status === 400 && /already verified/.test(r.message), `${r.status} ${r.message}`);

    // S12 unknown email
    r = await call('POST', '/verification/resend', { email: 'nobody.signup@example.com' });
    check('S12 unknown email gets a clear 404', r.status === 404, `${r.status} ${r.message}`);
} finally {
    await cleanup();
    await client.close();
}
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
