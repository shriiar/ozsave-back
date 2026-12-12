// House code + join request tests against a local server on the test database.
//   NODE_ENV=stg PORT=3001 DATABASE_NAME=ozsave-test npx nest start      (server under test)
//   node test/house-code/run.mjs
// Uses throwaway @example.com accounts and removes them (and their houses) at the end.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient } = require('mongodb');
const bcrypt = require('bcrypt');

const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const PASSWORD = 'Aa123456';
const SENT = /Request sent/;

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
const houses = db.collection('houses');
const requests = db.collection('housejoinrequests');

const PEOPLE = { hana: 'Hana Admin', milo: 'Milo Member', jay: 'Jay Joiner', gus: 'Gus Guesser', kim: 'Kim Declined', ola: 'Ola Owner' };
const email = (k) => `${k}.hcode@example.com`;

async function cleanup() {
    const ids = (await users.find({ email: { $in: Object.keys(PEOPLE).map(email) } }).toArray()).map((u) => u._id);
    await houses.deleteMany({ admin: { $in: ids } });
    await requests.deleteMany({ user: { $in: ids } });
    await db.collection('useranalytics').deleteMany({ user: { $in: ids } });
    await users.deleteMany({ _id: { $in: ids } });
}

async function call(method, url, token, body) {
    const headers = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await fetch(API + url, { method, headers, body: body ? JSON.stringify(body) : undefined });
    let json = {};
    try { json = await res.json(); } catch { }
    return { status: res.status, data: json.data, message: json.message ?? '' };
}

let pass = 0, fail = 0;
function check(name, ok, info = '') {
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${info ? '  — ' + info : ''}`);
}

await cleanup();
const now = new Date();
const hash = await bcrypt.hash(PASSWORD, 10);
const T = {}, ID = {};
for (const [k, name] of Object.entries(PEOPLE)) {
    const { insertedId } = await users.insertOne({ name, email: email(k), password: hash, role: 'user', house: null, houseInvitations: [], isVerified: true, createdAt: now, updatedAt: now });
    ID[k] = insertedId;
    const r = await call('POST', '/auth/login', null, { email: email(k), password: PASSWORD });
    T[k] = r.data?.accessToken;
    if (!T[k]) throw new Error(`login failed for ${k}: ${r.status} ${r.message}`);
}
const status = async (k) => (await call('GET', '/house/join-request', T[k])).data?.status;

try {
    // J1 a new house gets a code
    await call('POST', '/house/create', T.hana, { name: 'Code House' });
    const house = await houses.findOne({ admin: ID.hana });
    check('J1 new house has a 6-character code', /^[A-HJ-KMNP-Z2-9]{6}$/.test(house?.code ?? ''), house?.code);
    const CODE = house.code;

    // J2 admin sees the code
    let r = await call('GET', '/house/code', T.hana);
    check('J2 admin gets the code', r.data?.code === CODE, `${r.status} ${r.data?.code}`);

    // J3 wrong code: same answer, request holds no house
    r = await call('POST', '/house/join-request', T.gus, { code: 'ZZZZZZ' === CODE ? 'YYYYYY' : 'ZZZZZZ' });
    const gusReq = await requests.findOne({ user: ID.gus });
    check('J3 wrong code answers "Request sent", stores no house', r.status < 300 && SENT.test(r.message) && gusReq && gusReq.house === null && (await status('gus')) === 'pending', `${r.status} ${r.message}`);

    // J4 right code typed loosely (lower case, dash) is the same answer
    const loose = (CODE.slice(0, 3) + '-' + CODE.slice(3)).toLowerCase();
    r = await call('POST', '/house/join-request', T.milo, { code: loose });
    check('J4 right code (lower case, dash) answers the same', r.status < 300 && SENT.test(r.message) && (await status('milo')) === 'pending', `${r.status} ${r.message}`);

    // J5 code with the wrong length is refused (not a guess about houses)
    r = await call('POST', '/house/join-request', T.jay, { code: 'AB12' });
    check('J5 4-character code refused', r.status === 400 && /6 letters/.test(r.message), `${r.status} ${r.message}`);

    // J6 admin's list shows Milo only, with name and email
    r = await call('GET', '/house/requests', T.hana);
    const list = r.data ?? [];
    check('J6 admin sees Milo (name + email), not the wrong-code sender', list.length === 1 && list[0].user.name === PEOPLE.milo && list[0].user.email === email('milo'), JSON.stringify(list.map((x) => x.user?.name)));

    // J7 approve Milo
    r = await call('PUT', `/house/requests/${list[0]._id}/approve`, T.hana);
    const milo = await users.findOne({ _id: ID.milo });
    const h2 = await houses.findOne({ _id: house._id });
    check('J7 approve: Milo is in the house, request gone, status joined', r.status < 300 && String(milo.house) === String(house._id) && h2.members.some((m) => String(m) === String(ID.milo)) && !(await requests.findOne({ user: ID.milo })) && (await status('milo')) === 'joined', `${r.status} ${r.message}`);

    // J8 a plain member sees the code but not the requests
    r = await call('GET', '/house/code', T.milo);
    const r2 = await call('GET', '/house/requests', T.milo);
    check('J8 member gets the code; requests list is admin-only', r.data?.code === CODE && r2.status === 403, `${r.status} ${r2.status}`);

    // J9 someone already in a house can't send
    r = await call('POST', '/house/join-request', T.milo, { code: CODE });
    check('J9 member sending a request is refused', r.status === 400, `${r.status} ${r.message}`);

    // J10 decline Kim: she sees "not approved", list empty
    await call('POST', '/house/join-request', T.kim, { code: CODE });
    let kimReq = (await call('GET', '/house/requests', T.hana)).data?.[0];
    r = await call('PUT', `/house/requests/${kimReq._id}/decline`, T.hana);
    const left = (await call('GET', '/house/requests', T.hana)).data ?? [];
    check('J10 decline: Kim sees not_approved, list empty', r.status < 300 && (await status('kim')) === 'not_approved' && left.length === 0, `${r.status} ${await status('kim')}`);

    // J11 a declined request can't then be approved
    r = await call('PUT', `/house/requests/${kimReq._id}/approve`, T.hana);
    check('J11 approving a declined request fails', r.status === 404 && !(await users.findOne({ _id: ID.kim })).house, `${r.status} ${r.message}`);

    // J12 a request older than 7 days counts as not approved and leaves the list
    await call('POST', '/house/join-request', T.jay, { code: CODE });
    await requests.updateOne({ user: ID.jay }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const jayList = (await call('GET', '/house/requests', T.hana)).data ?? [];
    check('J12 expired request: not_approved, not listed', (await status('jay')) === 'not_approved' && jayList.length === 0, await status('jay'));

    // J13 the wrong-code request also ends as not approved after 7 days
    await requests.updateOne({ user: ID.gus }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    check('J13 wrong code ends as not_approved', (await status('gus')) === 'not_approved');

    // J14 cancel clears it
    await call('POST', '/house/join-request', T.jay, { code: CODE });
    r = await call('DELETE', '/house/join-request', T.jay);
    const jayList2 = (await call('GET', '/house/requests', T.hana)).data ?? [];
    check('J14 cancel: status none, gone from admin list', r.status < 300 && (await status('jay')) === 'none' && jayList2.length === 0, `${r.status}`);

    // J15 someone who makes their own house while waiting can't be approved
    await call('POST', '/house/join-request', T.ola, { code: CODE });
    const olaReq = (await call('GET', '/house/requests', T.hana)).data?.find((x) => x.user.name === PEOPLE.ola);
    await call('POST', '/house/create', T.ola, { name: 'Ola House' });
    const listAfter = (await call('GET', '/house/requests', T.hana)).data ?? [];
    r = await call('PUT', `/house/requests/${olaReq?._id}/approve`, T.hana);
    const ola = await users.findOne({ _id: ID.ola });
    check('J15 making a house drops the request; approving it fails', !!olaReq && listAfter.length === 0 && r.status === 404 && String(ola.house) !== String(house._id), `${r.status} ${r.message}`);

    // J16 only the admin can make a new code; the old code then finds nothing
    r = await call('PUT', '/house/code/new', T.milo);
    const forbidden = r.status === 403;
    r = await call('PUT', '/house/code/new', T.hana);
    const NEW = r.data?.code;
    await call('POST', '/house/join-request', T.jay, { code: CODE });
    const jayReq = await requests.findOne({ user: ID.jay });
    check('J16 new code: member refused, admin gets a new one, old code finds no house', forbidden && NEW && NEW !== CODE && jayReq.house === null, `${NEW}`);

    // J17 the new code works
    await call('POST', '/house/join-request', T.jay, { code: NEW });
    const jayReq2 = await requests.findOne({ user: ID.jay });
    check('J17 new code reaches the house', String(jayReq2.house) === String(house._id));

    // J18 more than 10 sends in an hour is refused
    let last;
    for (let i = 0; i < 12; i++) last = await call('POST', '/house/join-request', T.gus, { code: 'QQQQQQ' });
    check('J18 11th send in an hour refused (429)', last.status === 429, `${last.status} ${last.message}`);

    // J19 an older house without a code gets one when asked
    await houses.updateOne({ _id: house._id }, { $unset: { code: '' } });
    r = await call('GET', '/house/code', T.milo);
    check('J19 house without a code gets one on first ask', /^[A-Z2-9]{6}$/.test(r.data?.code ?? '') && (await houses.findOne({ _id: house._id })).code === r.data.code, r.data?.code);
} finally {
    await cleanup();
    await client.close();
}
console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
