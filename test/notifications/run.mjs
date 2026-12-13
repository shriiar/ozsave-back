// Who gets which push notification. Runs against a local server on the test database:
//   NODE_ENV=stg PORT=3001 DATABASE_NAME=ozsave-test npx nest start > LOG 2>&1
//   SERVER_LOG=LOG node test/notifications/run.mjs
// Makes three throwaway @example.com accounts (Ana, Bo, Cy) and a house, then reads the server's
// "[push] user=<id> ..." log line for every notification. No push is sent to a real phone.
// Everything it made is removed at the end.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
import { fileURLToPath } from 'url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(path.join(ROOT, 'package.json'));
const { MongoClient, ObjectId } = require('mongodb');

const API = process.env.TEST_API ?? 'http://localhost:3001/api';
const LOG = process.env.SERVER_LOG;
if (!LOG) throw new Error('Set SERVER_LOG to the test server log file');
const PASSWORD = 'Aa123456';
const PEOPLE = { ana: 'Ana Admin', bo: 'Bo Member', cy: 'Cy Member' };
const email = (k) => `notif.${k}@example.com`;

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

async function call(token, method, url, body) {
    const res = await fetch(API + url, {
        method,
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body ? JSON.stringify(body) : undefined,
    });
    let json = {};
    try { json = await res.json(); } catch { }
    return { ok: res.ok, status: res.status, data: json.data, message: json.message ?? '' };
}
const must = (r, what) => { if (!r.ok) throw new Error(`${what} failed: ${r.status} ${JSON.stringify(r.message)}`); return r; };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const today = () => new Date().toISOString();

/** Run an action and return the pushes it caused: [{ to: 'ana'|'bo'|'cy'|id, title, body }] */
const U = {};
async function pushesFrom(action) {
    const start = fs.statSync(LOG).size;
    await action();
    await sleep(900); // pushes go out after the response
    const fd = fs.openSync(LOG, 'r');
    const buf = Buffer.alloc(fs.statSync(LOG).size - start);
    fs.readSync(fd, buf, 0, buf.length, start);
    fs.closeSync(fd);
    const byId = Object.fromEntries(Object.entries(U).map(([k, u]) => [u.id, k]));
    return buf.toString('utf8').replace(/\x1b\[[0-9;]*m/g, '').split('\n').map((l) => l.match(/\[push\] user=(\w+) on=(\w+) phones=\d+ title=(".*?") body=(".*")\s*$/)).filter(Boolean)
        .map((m) => ({ to: byId[m[1]] ?? m[1], on: m[2] === 'true', title: JSON.parse(m[3]), body: JSON.parse(m[4]) }));
}
const to = (pushes) => pushes.map((p) => p.to).sort().join(',');
const one = (pushes, k) => pushes.find((p) => p.to === k);

let pass = 0, fail = 0;
function check(id, name, ok, info = '') {
    if (ok) pass++; else fail++;
    console.log(`${ok ? 'PASS' : 'FAIL'}  ${id} ${name}${info ? '  — ' + info : ''}`);
}

async function cleanup() {
    const users = await db.collection('users').find({ email: { $in: Object.keys(PEOPLE).map(email) } }).toArray();
    const ids = users.map((u) => u._id);
    const houses = await db.collection('houses').find({ $or: [{ admin: { $in: ids } }, { name: 'Notif House' }] }).toArray();
    const hids = houses.map((h) => h._id);
    for (const c of ['costs', 'billings', 'balances']) await db.collection(c).deleteMany({ $or: [{ house: { $in: hids } }, { paidBy: { $in: ids } }] });
    await db.collection('housejoinrequests').deleteMany({ user: { $in: ids } });
    await db.collection('verifications').deleteMany({ user: { $in: ids } });
    await db.collection('useranalytics').deleteMany({ $or: [{ user: { $in: ids } }, { house: { $in: hids } }] });
    await db.collection('houses').deleteMany({ _id: { $in: hids } });
    await db.collection('users').deleteMany({ _id: { $in: ids } });
}

await cleanup();
try {
    // ---- three verified accounts
    for (const [k, name] of Object.entries(PEOPLE)) {
        must(await call(null, 'POST', '/auth/signUp', { name, email: email(k), password: PASSWORD }), `sign up ${k}`);
        const line = fs.readFileSync(LOG, 'utf8').split('\n').filter((l) => l.includes(`to=${email(k)}`)).at(-1);
        const code = line.match(/subject=(\d{6})/)[1];
        must(await call(null, 'PUT', '/verification/verify', { email: email(k), code }), `verify ${k}`);
        const login = must(await call(null, 'POST', '/auth/login', { email: email(k), password: PASSWORD }), `login ${k}`);
        const u = await db.collection('users').findOne({ email: email(k) });
        U[k] = { id: u._id.toString(), token: login.data.accessToken };
    }
    const relogin = async (k) => { U[k].token = (await call(null, 'POST', '/auth/login', { email: email(k), password: PASSWORD })).data.accessToken; };

    // ---- house: Ana makes it, Bo and Cy ask to join
    must(await call(U.ana.token, 'POST', '/house/create', { name: 'Notif House' }), 'create house');
    await relogin('ana');
    const code = (await call(U.ana.token, 'GET', '/house/code')).data.code;

    let p = await pushesFrom(async () => must(await call(U.bo.token, 'POST', '/house/join-request', { code }), 'bo request'));
    check('N1', 'Join request: only the admin hears, with the name', to(p) === 'ana' && /Notif House/.test(p[0].title) && /Bo Member wants to join/.test(p[0].body), JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.bo.token, 'POST', '/house/join-request', { code }), 'bo resend'));
    check('N2', 'Sending the same request again doesn\'t notify the admin again', p.length === 0, JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.cy.token, 'POST', '/house/join-request', { code: 'ZZZZZZ' }), 'cy wrong code'));
    check('N3', 'A wrong code notifies nobody', p.length === 0, JSON.stringify(p));

    must(await call(U.cy.token, 'POST', '/house/join-request', { code }), 'cy request');
    const reqs = (await call(U.ana.token, 'GET', '/house/requests')).data;
    const boReq = reqs.find((r) => r.user.email === email('bo'));
    const cyReq = reqs.find((r) => r.user.email === email('cy'));
    p = await pushesFrom(async () => must(await call(U.ana.token, 'PUT', `/house/requests/${boReq._id}/approve`), 'approve bo'));
    check('N4', 'Approval: the person hears they\'re in, by house name', to(p) === 'bo' && p[0].title === "You're in Notif House" && /Ana approved/.test(p[0].body), JSON.stringify(p));
    p = await pushesFrom(async () => must(await call(U.ana.token, 'PUT', `/house/requests/${cyReq._id}/decline`), 'decline cy'));
    check('N5', 'Declining is quiet', p.length === 0, JSON.stringify(p));
    must(await call(U.cy.token, 'POST', '/house/join-request', { code }), 'cy again');
    const cyReq2 = (await call(U.ana.token, 'GET', '/house/requests')).data.find((r) => r.user.email === email('cy'));
    must(await call(U.ana.token, 'PUT', `/house/requests/${cyReq2._id}/approve`), 'approve cy');
    await relogin('bo'); await relogin('cy');

    // ---- costs
    // several at once is the receipt-scan path (categorized)
    const addCost = (by, costs) => call(U[by].token, 'POST', '/cost/add', { categorized: costs.length > 1, costs });
    const item = (name, amount, paid, shared) => ({ name, amount, category: 'groceries', paidBy: U[paid].id, sharedBy: shared.map((k) => U[k].id), date: today() });

    p = await pushesFrom(async () => must(await addCost('ana', [item('Groceries', 30, 'ana', ['ana', 'bo', 'cy'])]), 'add'));
    check('N6', 'Cost added: everyone sharing it except who added it', to(p) === 'bo,cy', to(p));
    check('N7', 'Wording: who, what, amount and your share', one(p, 'bo')?.title === 'Ana added Groceries' && one(p, 'bo')?.body === '$30.00 · your share $10.00', JSON.stringify(one(p, 'bo')));
    const groceries = (await db.collection('costs').findOne({ name: 'Groceries' }))._id.toString();

    p = await pushesFrom(async () => must(await addCost('bo', [item('Taxi', 20, 'cy', ['bo'])]), 'add taxi'));
    check('N8', 'The payer hears even when not sharing it ("paid by you")', to(p) === 'cy' && one(p, 'cy')?.body === '$20.00 · paid by you', JSON.stringify(p));

    p = await pushesFrom(async () => must(await addCost('ana', [item('Solo lunch', 15, 'ana', ['ana'])]), 'personal'));
    check('N9', 'A personal cost notifies nobody', p.length === 0, JSON.stringify(p));

    p = await pushesFrom(async () => must(await addCost('ana', [item('Milk', 6, 'ana', ['ana', 'bo']), item('Bread', 4, 'ana', ['ana', 'bo']), item('Eggs', 9, 'ana', ['ana', 'bo', 'cy'])]), 'add 3'));
    check('N10', 'Several costs at once: one push each, grouped', to(p) === 'bo,cy' && one(p, 'bo')?.title === 'Ana added 3 costs' && one(p, 'bo')?.body === 'Your share $8.00' && one(p, 'cy')?.title === 'Ana added Eggs', JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.bo.token, 'PUT', `/cost/edit/${groceries}`, { notes: 'from Aldi' }), 'edit notes'));
    check('N11', 'Editing only the notes is quiet', p.length === 0, JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.bo.token, 'PUT', `/cost/edit/${groceries}`, { amount: 45 }), 'edit amount'));
    check('N12', 'Amount edit: everyone else on it hears, with old → new', to(p) === 'ana,cy' && one(p, 'ana')?.title === 'Bo edited Groceries' && one(p, 'ana')?.body === '$30.00 → $45.00 · your share $15.00', JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.ana.token, 'PUT', `/cost/edit/${groceries}`, { sharedBy: [U.ana.id, U.bo.id] }), 'drop cy'));
    check('N13', 'Someone taken off hears they were taken off', one(p, 'cy')?.title === 'Ana took you off Groceries' && to(p) === 'bo,cy', JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.ana.token, 'PUT', `/cost/edit/${groceries}`, { sharedBy: [U.ana.id, U.bo.id, U.cy.id] }), 'add cy back'));
    check('N14', 'Someone put on hears they were added', one(p, 'cy')?.title === 'Ana added you to Groceries' && one(p, 'cy')?.body === '$45.00 · your share $15.00', JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.cy.token, 'DELETE', `/cost/delete/${groceries}`), 'delete'));
    check('N15', 'Cost deleted: everyone else on it hears', to(p) === 'ana,bo' && one(p, 'ana')?.title === 'Cy deleted Groceries' && one(p, 'ana')?.body === '$45.00 · paid by you · your share was $15.00', JSON.stringify(p));

    // ---- bills
    const start = new Date(Date.now() + 5 * 864e5).toISOString();
    p = await pushesFrom(async () => must(await call(U.ana.token, 'POST', '/billing/add', { name: 'Internet', amount: 90, category: 'utilities', frequency: 'monthly', startDate: start, paidBy: U.ana.id, sharedBy: [U.ana.id, U.bo.id, U.cy.id] }), 'add bill'));
    check('N16', 'Bill added: everyone else on it, with how often', to(p) === 'bo,cy' && one(p, 'bo')?.title === 'Ana added the bill Internet' && one(p, 'bo')?.body === '$90.00 a month · your share $30.00', JSON.stringify(p));
    const internet = (await db.collection('billings').findOne({ name: 'Internet' }))._id.toString();

    p = await pushesFrom(async () => must(await call(U.bo.token, 'PUT', `/billing/edit/${internet}`, { notes: 'NBN' }), 'bill notes'));
    check('N17', 'Bill notes edit is quiet', p.length === 0, JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.bo.token, 'PUT', `/billing/edit/${internet}`, { amount: 99 }), 'bill amount'));
    check('N18', 'Bill amount edit: everyone else on it hears', to(p) === 'ana,cy' && one(p, 'cy')?.body === '$90.00 a month → $99.00 a month · your share $33.00', JSON.stringify(p));

    p = await pushesFrom(async () => must(await call(U.ana.token, 'DELETE', `/billing/delete/${internet}`), 'delete bill'));
    check('N19', 'Bill deleted: everyone else on it hears', to(p) === 'bo,cy' && one(p, 'bo')?.title === 'Ana deleted the bill Internet', JSON.stringify(p));

    // ---- phones and the switch
    const tokenA = 'ExponentPushToken[notif-test-aaaaaaaaaaaa]';
    must(await call(U.bo.token, 'PUT', '/notifications/token', { token: tokenA, platform: 'ios' }), 'bo token');
    must(await call(U.cy.token, 'PUT', '/notifications/token', { token: tokenA, platform: 'ios' }), 'cy same phone');
    const boDoc = await db.collection('users').findOne({ _id: new ObjectId(U.bo.id) });
    const cyDoc = await db.collection('users').findOne({ _id: new ObjectId(U.cy.id) });
    check('N20', 'A phone belongs to whoever signed in last on it', !(boDoc.pushTokens ?? []).length && cyDoc.pushTokens?.length === 1, `bo=${boDoc.pushTokens?.length} cy=${cyDoc.pushTokens?.length}`);
    const bad = await call(U.bo.token, 'PUT', '/notifications/token', { token: 'not-a-token' });
    check('N21', 'A made-up token is refused with a 400', bad.status === 400, `${bad.status}`);
    must(await call(U.cy.token, 'PUT', '/notifications/token/remove', { token: tokenA }), 'remove');
    check('N22', 'Signing out removes the phone', !((await db.collection('users').findOne({ _id: new ObjectId(U.cy.id) })).pushTokens ?? []).length);
    const prof = await call(U.cy.token, 'GET', '/user/profile');
    check('N23', 'Profile shows the switch but never the phone tokens', prof.data && prof.data.pushTokens === undefined && prof.data.notificationsEnabled !== false, JSON.stringify(Object.keys(prof.data ?? {})));

    must(await call(U.bo.token, 'PUT', '/notifications/settings', { enabled: false }), 'bo off');
    p = await pushesFrom(async () => must(await addCost('ana', [item('Pizza', 30, 'ana', ['ana', 'bo', 'cy'])]), 'pizza'));
    check('N24', 'Switched off: nothing goes to that person\'s phones', one(p, 'bo')?.on === false && one(p, 'cy')?.on === true, JSON.stringify(p.map((x) => [x.to, x.on])));
    const prof2 = await call(U.bo.token, 'GET', '/user/profile');
    check('N25', 'Profile shows the switch off', prof2.data?.notificationsEnabled === false, `${prof2.data?.notificationsEnabled}`);
} finally {
    await cleanup();
    await client.close();
}
console.log(`\n${pass}/${pass + fail} passed`);
process.exit(fail ? 1 : 0);
