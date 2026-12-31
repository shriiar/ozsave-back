// Once: turn each house's "who owes whom" into real pairs (see BalanceService.compactHouseBalances).
//
// Until now every change ended by shortening the house's debts across people (Teen owes Mum and Mum owes
// Dad was stored as Teen owes Dad). This works the pairs out again from the house's own history: every
// cost (who paid, who shares it) and every confirmed payment. It's only done where that's exact:
//   - nobody on any of the house's costs or payments has left (when someone leaves, what they owed became
//     loans worked out from the shortened rows, so the history no longer adds up to what's owed now), and
//   - each person's total comes out the same as now (owed to them minus what they owe), to the cent.
// Any other house keeps its rows as they are; from now on its changes are recorded in real pairs.
import mongoose, { Types } from 'mongoose';
import { inTransaction } from 'src/common/utils/transaction';
import { splitEvenCents } from './balance.service';

const KEY = 'balances-real-pairs';

export async function rebuildRealPairs(connection: mongoose.Connection) {
    const db = connection.db;
    if (await db.collection('migrations').findOne({ _id: KEY as any })) return null;

    const done = { rebuilt: 0, unchanged: 0, skippedLeft: 0, skippedMismatch: 0 };
    const houses = await db.collection('houses').find({}, { projection: { members: 1 } }).toArray();
    for (const h of houses) {
        const result = await inTransaction(connection, async (session) => {
            const members = new Set(((h.members ?? []) as any[]).map(String));
            const costs = await db.collection('costs')
                .find({ house: h._id }, { session, projection: { paidBy: 1, sharedBy: 1, amountCents: 1, lockedAt: 1 } })
                .toArray();
            const pays = await db.collection('settlements')
                .find({ house: h._id, open: { $ne: true }, status: { $nin: ['pending', 'rejected'] } }, { session, projection: { fromUser: 1, toUser: 1, amountCents: 1 } })
                .toArray();
            const people = [
                ...costs.flatMap(c => [c.paidBy, ...(c.sharedBy ?? [])]),
                ...pays.flatMap(p => [p.fromUser, p.toUser]),
            ].map(String);
            if (costs.some(c => c.lockedAt) || people.some(id => !members.has(id))) return 'skippedLeft' as const;

            // owes[a][b]: what a owes b, before netting the two directions
            const owes = new Map<string, number>();
            const add = (from: string, to: string, cents: number) => {
                if (from === to || !cents) return;
                owes.set(`${from}>${to}`, (owes.get(`${from}>${to}`) ?? 0) + cents);
            };
            for (const c of costs) {
                const shared = ((c.sharedBy ?? []) as any[]).map(String);
                const cents = Number(c.amountCents) || 0;
                if (cents <= 0 || !shared.length) continue;
                const parts = splitEvenCents(cents, shared.length);
                shared.forEach((id, i) => add(id, String(c.paidBy), parts[i]));
            }
            // a confirmed payment from A to B: B "owes" A that much back, which takes it off what A owes B
            for (const p of pays) add(String(p.toUser), String(p.fromUser), Number(p.amountCents) || 0);

            const rows: { from: string; to: string; amountCents: number }[] = [];
            const seen = new Set<string>();
            for (const k of owes.keys()) {
                const [a, b] = k.split('>');
                const pair = [a, b].sort().join('|');
                if (seen.has(pair)) continue;
                seen.add(pair);
                const net = (owes.get(`${a}>${b}`) ?? 0) - (owes.get(`${b}>${a}`) ?? 0);
                if (net > 0) rows.push({ from: a, to: b, amountCents: net });
                else if (net < 0) rows.push({ from: b, to: a, amountCents: -net });
            }

            const current = await db.collection('balances').find({ house: h._id, amountCents: { $gt: 0 } }, { session }).toArray();
            const totals = (list: { from: any; to: any; amountCents: number }[]) => {
                const t = new Map<string, number>();
                for (const r of list) {
                    t.set(String(r.from), (t.get(String(r.from)) ?? 0) - r.amountCents);
                    t.set(String(r.to), (t.get(String(r.to)) ?? 0) + r.amountCents);
                }
                return t;
            };
            const before = totals(current as any);
            const after = totals(rows);
            const ids = new Set([...before.keys(), ...after.keys()]);
            if ([...ids].some(id => (before.get(id) ?? 0) !== (after.get(id) ?? 0))) return 'skippedMismatch' as const;

            const same = (a: any[], b: any[]) =>
                a.length === b.length &&
                a.map(r => `${r.from}>${r.to}:${r.amountCents}`).sort().join() === b.map(r => `${r.from}>${r.to}:${r.amountCents}`).sort().join();
            if (same(current, rows)) return 'unchanged' as const;

            await db.collection('balances').deleteMany({ house: h._id }, { session });
            if (rows.length) {
                await db.collection('balances').insertMany(
                    rows.map(r => ({
                        house: h._id,
                        from: new Types.ObjectId(r.from),
                        to: new Types.ObjectId(r.to),
                        amountCents: r.amountCents,
                        createdAt: new Date(),
                        updatedAt: new Date(),
                    })),
                    { session },
                );
            }
            return 'rebuilt' as const;
        });
        done[result]++;
    }
    await db.collection('migrations').insertOne({ _id: KEY as any, ranAt: new Date(), ...done });
    return done;
}
