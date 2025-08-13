import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import { Cost } from 'src/modules/cost/cost.model';
import { House } from 'src/modules/house/house.model';
import { Balance, BalanceDocument } from '../balance.model';

type BalanceMode = 'add' | 'delete' | 'edit';
type IdLike = Types.ObjectId | string;

interface CostShape {
    house: IdLike;
    paidBy: IdLike;
    sharedBy: IdLike[];
    amount: number; // dollars
}

type LeanBalance = {
    _id: Types.ObjectId;
    house: Types.ObjectId;
    from: Types.ObjectId;
    to: Types.ObjectId;
    amount: number; // dollars
};

const toId = (v: IdLike) => new Types.ObjectId(v);
const isSameId = (a: IdLike, b: IdLike) => toId(a).toString() === toId(b).toString();
const toCents = (n: number) => Math.round(n * 100);
const fromCents = (c: number) => Math.round(c) / 100;

/** equal split of cents with fair remainder */
function splitEvenCents(totalCents: number, n: number): number[] {
    if (n <= 0) return [];
    const base = Math.floor(totalCents / n);
    let rem = totalCents - base * n;
    const shares = Array(n).fill(base);
    for (let i = 0; i < rem; i++) shares[i] += 1;
    return shares;
}

@Injectable()
export class BalanceService {
    constructor(
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Cost.name) private readonly costModel: Model<Cost>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<BalanceDocument>,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    // public helpers the CostService should call
    async applyForAdd(cost: CostShape, session?: ClientSession) {
        await this.setBalance({ mode: 'add', cost, session });
    }
    async applyForRemove(cost: CostShape, session?: ClientSession) {
        await this.setBalance({ mode: 'delete', cost, session });
    }
    async applyForEdit(oldCost: CostShape, newCost: CostShape, session?: ClientSession) {
        await this.setBalance({ mode: 'delete', cost: oldCost, session });
        await this.setBalance({ mode: 'add', cost: newCost, session });
    }

    /**
     * Core engine: mutate pairwise balances for a single cost
     * - nets reverse directions
     * - deletes when a pair nets to zero
     * - uses cents to avoid float drift
     */
    private async setBalance(args: { mode: BalanceMode; cost: CostShape; session?: ClientSession }) {
        const { mode, cost, session } = args;

        if (!cost || !cost.sharedBy || cost.sharedBy.length === 0) return;
        if (cost.amount <= 0) return;

        const houseId = toId(cost.house);
        const payerId = toId(cost.paidBy);

        const sharedIds = cost.sharedBy.map(toId);
        const debtors = sharedIds.filter(u => !isSameId(u, payerId));
        if (debtors.length === 0) return;

        const factor = mode === 'delete' ? -1 : 1;

        const amountCents = toCents(cost.amount);
        const perPersonCents = splitEvenCents(amountCents, sharedIds.length);

        // debtorId -> deltaCents
        const debtorDeltas = new Map<string, number>();
        for (let i = 0; i < sharedIds.length; i++) {
            const uid = sharedIds[i];
            if (uid.equals(payerId)) continue;
            const key = uid.toString();
            const deltaCents = factor * perPersonCents[i];
            debtorDeltas.set(key, (debtorDeltas.get(key) ?? 0) + deltaCents);
        }

        const debtorIds = Array.from(debtorDeltas.keys()).map(s => new Types.ObjectId(s));
        const existing = await this.balanceModel
            .find({
                house: houseId,
                $or: [
                    { from: { $in: debtorIds }, to: payerId },
                    { from: payerId, to: { $in: debtorIds } },
                ],
            })
            .select({ _id: 1, house: 1, from: 1, to: 1, amount: 1 })
            .lean<LeanBalance[]>()
            .session(session ?? null);

        const key = (from: Types.ObjectId, to: Types.ObjectId) => `${from}->${to}`;
        const existingMap = new Map<string, LeanBalance>();
        for (const b of existing) existingMap.set(key(b.from, b.to), b);

        const ops: mongoose.AnyBulkWriteOperation<BalanceDocument>[] = [];

        for (const [debtorStr, deltaCents] of debtorDeltas.entries()) {
            if (!deltaCents) continue;

            const debtorId = new Types.ObjectId(debtorStr);
            const kd = key(debtorId, payerId);
            const kr = key(payerId, debtorId);
            const direct = existingMap.get(kd);
            const rev = existingMap.get(kr);

            let existingNetCents = 0;
            if (direct) existingNetCents += toCents(direct.amount);
            if (rev) existingNetCents -= toCents(rev.amount);

            const newNetCents = existingNetCents + deltaCents;

            if (direct && newNetCents <= 0) ops.push({ deleteOne: { filter: { _id: direct._id } } });
            if (rev && newNetCents >= 0) ops.push({ deleteOne: { filter: { _id: rev._id } } });

            if (newNetCents === 0) continue;
            if (newNetCents > 0) {
                ops.push({
                    updateOne: {
                        filter: { house: houseId, from: debtorId, to: payerId },
                        update: { $set: { amount: fromCents(newNetCents) } },
                        upsert: true,
                    },
                });
            } else {
                ops.push({
                    updateOne: {
                        filter: { house: houseId, from: payerId, to: debtorId },
                        update: { $set: { amount: fromCents(-newNetCents) } },
                        upsert: true,
                    },
                });
            }
        }

        if (ops.length) await this.balanceModel.bulkWrite(ops, { session });
    }

    /**
    Compact a house's ledger to minimal settlements
    deletes all current pairwise docs
    writes the minimal settlement set
    If everyone is settled, leaves the collection empty for that house.
     */
    async compactHouseBalances(houseId: IdLike, session?: ClientSession) {
        const house = toId(houseId);

        const rows = await this.balanceModel
            .find({ house })
            .select({ from: 1, to: 1, amount: 1 })
            .lean<Pick<LeanBalance, 'from' | 'to' | 'amount'>[]>()
            .session(session ?? null);

        const settlements = this.computeMinimalSettlements(rows);

        const ops: mongoose.AnyBulkWriteOperation<BalanceDocument>[] = [];
        ops.push({ deleteMany: { filter: { house } } });

        for (const s of settlements) {
            ops.push({
                updateOne: {
                    filter: { house, from: s.from, to: s.to },
                    update: { $set: { amount: s.amount } },
                    upsert: true,
                },
            });
        }

        if (ops.length) await this.balanceModel.bulkWrite(ops, { session });
    }

    /** view helper if you need it without rewriting the DB */
    async computeMinimalSettlementsForHouse(houseId: IdLike, session?: ClientSession) {
        const rows = await this.balanceModel
            .find({ house: toId(houseId) })
            .select({ from: 1, to: 1, amount: 1 })
            .lean<Pick<LeanBalance, 'from' | 'to' | 'amount'>[]>()
            .session(session ?? null);

        return this.computeMinimalSettlements(rows);
    }

    // pure function to collapse cycles to minimal payer->receiver transfers
    private computeMinimalSettlements(
        balances: Pick<LeanBalance, 'from' | 'to' | 'amount'>[],
    ): { from: Types.ObjectId; to: Types.ObjectId; amount: number }[] {
        const net = new Map<string, number>();

        for (const b of balances) {
            const from = toId(b.from).toString();
            const to = toId(b.to).toString();
            const cents = toCents(b.amount);
            net.set(from, (net.get(from) ?? 0) - cents);
            net.set(to, (net.get(to) ?? 0) + cents);
        }

        const debtors: { id: string; cents: number }[] = [];
        const creditors: { id: string; cents: number }[] = [];
        for (const [id, cents] of net.entries()) {
            if (cents < 0) debtors.push({ id, cents: -cents });
            else if (cents > 0) creditors.push({ id, cents });
        }

        // greedy match (fine for <=50 users)
        const settlements: { from: Types.ObjectId; to: Types.ObjectId; amount: number }[] = [];
        let i = 0, j = 0;
        while (i < debtors.length && j < creditors.length) {
            const pay = Math.min(debtors[i].cents, creditors[j].cents);
            settlements.push({
                from: new Types.ObjectId(debtors[i].id),
                to: new Types.ObjectId(creditors[j].id),
                amount: fromCents(pay),
            });
            debtors[i].cents -= pay;
            creditors[j].cents -= pay;
            if (debtors[i].cents === 0) i++;
            if (creditors[j].cents === 0) j++;
        }
        return settlements;
    }

    // optional targeted settlement if a user pays another directly
    async settlePair(houseId: IdLike, from: IdLike, to: IdLike, amount: number, session?: ClientSession) {
        const house = toId(houseId);
        const f = toId(from);
        const t = toId(to);

        const doc = await this.balanceModel.findOne({ house, from: f, to: t }).session(session ?? null);
        if (!doc) return;

        const newAmt = +(Math.round((doc.amount - amount) * 100) / 100).toFixed(2);
        if (newAmt <= 0) {
            await this.balanceModel.deleteOne({ _id: doc._id }).session(session ?? null);
        } else {
            doc.amount = newAmt;
            await doc.save({ session });
        }
    }
}