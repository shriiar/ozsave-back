// One-time: link costs that bills made (before costs had a `billing` field) to their bill.
//
//   node link-bill-costs.mjs test            dry run on ozsave-test (counts only)
//   node link-bill-costs.mjs test --apply    link them on ozsave-test
//   node link-bill-costs.mjs prod            dry run on production
//   node link-bill-costs.mjs prod --apply    back up `costs`, then link them on production
//   node link-bill-costs.mjs <db> --undo <backup dir>   unset `billing` on exactly the costs that run linked
//
// A cost is a bill's when (the bill job copies these from the bill):
//   - it has no `billing` yet
//   - same name as the bill (case and spaces ignored), same payer
//   - dated on or after the day the bill was made (a bill can't have made a cost before it existed)
//   - and no other bill fits too (those are skipped and counted, never guessed)
// Amount and category aren't required: a bill's price or category can change after its early payments.
// Prints counts only: no names, amounts or people. Never prints the connection string.
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';
const ROOT = '/Applications/projects/ozsave-back';
const require = createRequire(ROOT + '/package.json');
const { MongoClient } = require('mongodb');

const [target, flag, undoDir] = process.argv.slice(2);
if (!['test', 'prod'].includes(target)) throw new Error('First argument: test or prod');
const env = {};
for (const line of fs.readFileSync(ROOT + '/.env.stg', 'utf8').split('\n')) {
    const i = line.indexOf('=');
    if (i < 1 || line.trim().startsWith('#')) continue;
    env[line.slice(0, i).trim()] = line.slice(i + 1).trim().replace(/^["']|["']$/g, '');
}
const dbName = target === 'test' ? 'ozsave-test' : env.DATABASE_NAME;
const client = new MongoClient(env.DATABASE_HOST);
await client.connect();
const db = client.db(dbName);
console.log(`database: ${db.databaseName}${flag === '--apply' ? ' (APPLY)' : flag === '--undo' ? ' (UNDO)' : ' (dry run)'}`);

const norm = (s) => String(s ?? '').trim().toLowerCase();
const dayOf = (d) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Australia/Sydney' }).format(new Date(d));

try {
    if (flag === '--undo') {
        const ids = JSON.parse(fs.readFileSync(path.join(undoDir, 'linked.json'), 'utf8')).map((x) => x.cost);
        const { ObjectId } = require('mongodb');
        const r = await db.collection('costs').updateMany({ _id: { $in: ids.map((i) => new ObjectId(i)) } }, { $unset: { billing: '' } });
        console.log('unlinked', r.modifiedCount, 'of', ids.length);
    } else {
        const bills = await db.collection('billings').find({}, { projection: { name: 1, paidBy: 1, createdAt: 1, startDate: 1 } }).toArray();
        const byKey = new Map();
        for (const b of bills) {
            const key = `${norm(b.name)}|${String(b.paidBy)}`;
            if (!byKey.has(key)) byKey.set(key, []);
            byKey.get(key).push({ id: b._id, from: dayOf(b.createdAt ?? b.startDate) });
        }
        const costs = await db.collection('costs')
            .find({ $or: [{ billing: { $exists: false } }, { billing: null }] }, { projection: { name: 1, paidBy: 1, date: 1 } })
            .toArray();

        const links = [];
        let ambiguous = 0, tooEarly = 0;
        for (const c of costs) {
            const candidates = (byKey.get(`${norm(c.name)}|${String(c.paidBy)}`) ?? []);
            if (!candidates.length) continue;
            const fits = candidates.filter((b) => dayOf(c.date) >= b.from);
            if (!fits.length) { tooEarly++; continue; }
            if (fits.length > 1) { ambiguous++; continue; }
            links.push({ cost: c._id, bill: fits[0].id });
        }
        const already = await db.collection('costs').countDocuments({ billing: { $type: 'objectId' } });
        console.log(`bills ${bills.length} · costs without a link ${costs.length} · already linked ${already}`);
        console.log(`to link ${links.length} (to ${new Set(links.map((l) => String(l.bill))).size} bills) · skipped: could be 2+ bills ${ambiguous}, dated before the bill existed ${tooEarly}`);

        if (flag === '--apply' && links.length) {
            const dir = path.join(ROOT, 'backups', `before-link-bill-costs-${target}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
            fs.mkdirSync(dir, { recursive: true });
            const all = await db.collection('costs').find({}).toArray();
            fs.writeFileSync(path.join(dir, 'costs.json'), JSON.stringify(all));
            fs.writeFileSync(path.join(dir, 'linked.json'), JSON.stringify(links.map((l) => ({ cost: String(l.cost), bill: String(l.bill) }))));
            console.log(`backup: ${all.length} costs saved, plus the list of links (for --undo)`);
            const r = await db.collection('costs').bulkWrite(
                links.map((l) => ({
                    updateOne: { filter: { _id: l.cost, $or: [{ billing: { $exists: false } }, { billing: null }] }, update: { $set: { billing: l.bill } } },
                })),
                { ordered: false },
            );
            console.log(`linked ${r.modifiedCount} of ${links.length}`);
            console.log(`backup folder: ${path.relative(ROOT, dir)}`);
        }
    }
} finally {
    await client.close();
}
