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
  amountCents: number; // integer cents
}

type LeanBalance = {
  _id: Types.ObjectId;
  house: Types.ObjectId;
  from: Types.ObjectId;
  to: Types.ObjectId;
  amountCents: number; // integer cents in DB
};

const toId = (v: IdLike) => new Types.ObjectId(v);
const isSameId = (a: IdLike, b: IdLike) => toId(a).toString() === toId(b).toString();

/** Equal split with fair remainder distribution */
export function splitEvenCents(totalCents: number, n: number): number[] {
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
    @InjectModel(Balance.name) private readonly balanceModel: Model<BalanceDocument>,
    @InjectConnection() private readonly connection: mongoose.Connection,
  ) { }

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
   * Changes to one house's balances take turns. Every change writes to the house first, so two at the
   * same moment clash here and MongoDB aborts one (it's run again by inTransaction) instead of both
   * working from the same starting balances: compacting deletes and rewrites every row, and rows one
   * transaction adds are invisible to the other's delete.
   */
  async lockHouse(houseId: IdLike, session?: ClientSession) {
    if (!houseId || !session) return;
    await this.connection
      .collection('houses')
      .updateOne({ _id: toId(houseId) }, { $inc: { balanceVersion: 1 } }, { session });
  }

  private async setBalance(args: { mode: BalanceMode; cost: CostShape; session?: ClientSession }) {
    const { mode, cost, session } = args;

    if (!cost || !cost.sharedBy || cost.sharedBy.length === 0) return;
    if (!Number.isFinite(cost.amountCents) || cost.amountCents <= 0) return;

    const payerId = toId(cost.paidBy);

    const sharedIds = cost.sharedBy.map(toId);
    const debtors = sharedIds.filter(u => !isSameId(u, payerId));
    if (debtors.length === 0) return;
    if (!cost.house) return; // nobody owes anyone outside a house

    const houseId = toId(cost.house);
    await this.lockHouse(houseId, session);

    const factor = mode === 'delete' ? -1 : 1;

    const perPersonCents = splitEvenCents(cost.amountCents, sharedIds.length);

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
      .select({ _id: 1, house: 1, from: 1, to: 1, amountCents: 1 })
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
      if (direct) existingNetCents += direct.amountCents;
      if (rev) existingNetCents -= rev.amountCents;

      const newNetCents = existingNetCents + deltaCents;

      if (direct && newNetCents <= 0) ops.push({ deleteOne: { filter: { _id: direct._id } } });
      if (rev && newNetCents >= 0) ops.push({ deleteOne: { filter: { _id: rev._id } } });

      if (newNetCents === 0) continue;

      if (newNetCents > 0) {
        // debtor owes payer
        ops.push({
          updateOne: {
            filter: { house: houseId, from: debtorId, to: payerId },
            update: { $set: { amountCents: newNetCents } },
            upsert: true,
          },
        });
      } else {
        // payer owes debtor
        ops.push({
          updateOne: {
            filter: { house: houseId, from: payerId, to: debtorId },
            update: { $set: { amountCents: -newNetCents } },
            upsert: true,
          },
        });
      }
    }

    if (ops.length) await this.balanceModel.bulkWrite(ops, { session });
  }

  /**
   * "Who owes whom" is real pairs: each row is what one person owes another from what they actually shared
   * (setBalance already nets the two directions of a pair). Debts are no longer shortened across people
   * (Teen owes Mum, Mum owes Dad no longer becomes Teen owes Dad), because a payment Teen sent Mum could
   * then never be accepted. Kept so callers still take the house lock at the same point.
   */
  async compactHouseBalances(houseId: IdLike, session?: ClientSession) {
    await this.lockHouse(toId(houseId), session);
  }

  /** The old shortening, no longer used (see compactHouseBalances) */
  private async shortenHouseBalances(houseId: IdLike, session?: ClientSession) {
    const house = toId(houseId);
    await this.lockHouse(house, session);

    const rows = await this.balanceModel
      .find({ house })
      .select({ from: 1, to: 1, amountCents: 1 })
      .lean<Pick<LeanBalance, 'from' | 'to' | 'amountCents'>[]>()
      .session(session ?? null);

    const settlements = this.computeMinimalSettlements(rows);

    const ops: mongoose.AnyBulkWriteOperation<BalanceDocument>[] = [];
    ops.push({ deleteMany: { filter: { house } } });

    for (const s of settlements) {
      ops.push({
        updateOne: {
          filter: { house, from: s.from, to: s.to },
          update: { $set: { amountCents: s.amountCents } },
          upsert: true,
        },
      });
    }

    if (ops.length) await this.balanceModel.bulkWrite(ops, { session });
  }

  async computeMinimalSettlementsForHouse(houseId: IdLike, session?: ClientSession) {
    const rows = await this.balanceModel
      .find({ house: toId(houseId) })
      .select({ from: 1, to: 1, amountCents: 1 })
      .lean<Pick<LeanBalance, 'from' | 'to' | 'amountCents'>[]>()
      .session(session ?? null);

    // real pairs, as stored (see compactHouseBalances)
    const centsSettlements = rows.filter(r => r.amountCents > 0);

    // return to the client in dollars with 2dp
    return centsSettlements.map(s => ({
      from: s.from,
      to: s.to,
      amount: Number((s.amountCents / 100).toFixed(2)),
    }));
  }

  // Collapse cycles to minimal payer->receiver transfers (all in cents)
  private computeMinimalSettlements(
    balances: Pick<LeanBalance, 'from' | 'to' | 'amountCents'>[],
  ): { from: Types.ObjectId; to: Types.ObjectId; amountCents: number }[] {
    const net = new Map<string, number>(); // id -> net cents (credit +, debt -)

    for (const b of balances) {
      const from = toId(b.from).toString();
      const to = toId(b.to).toString();
      const cents = b.amountCents;
      net.set(from, (net.get(from) ?? 0) - cents);
      net.set(to, (net.get(to) ?? 0) + cents);
    }

    const debtors: { id: string; cents: number }[] = [];
    const creditors: { id: string; cents: number }[] = [];
    for (const [id, cents] of net.entries()) {
      if (cents < 0) debtors.push({ id, cents: -cents });
      else if (cents > 0) creditors.push({ id, cents });
    }

    const settlements: { from: Types.ObjectId; to: Types.ObjectId; amountCents: number }[] = [];
    let i = 0, j = 0;
    while (i < debtors.length && j < creditors.length) {
      const pay = Math.min(debtors[i].cents, creditors[j].cents);
      settlements.push({
        from: new Types.ObjectId(debtors[i].id),
        to: new Types.ObjectId(creditors[j].id),
        amountCents: pay,
      });
      debtors[i].cents -= pay;
      creditors[j].cents -= pay;
      if (debtors[i].cents === 0) i++;
      if (creditors[j].cents === 0) j++;
    }
    return settlements;
  }

  // When a user pays another directly (amount in cents)
  async settlePair(houseId: IdLike, from: IdLike, to: IdLike, amountCents: number, session?: ClientSession) {
    if (!Number.isFinite(amountCents) || amountCents <= 0) return;

    const house = toId(houseId);
    const f = toId(from);
    const t = toId(to);

    const doc = await this.balanceModel.findOne({ house, from: f, to: t }).session(session ?? null);
    if (!doc) return;

    const newAmt = doc.amountCents - amountCents;
    if (newAmt <= 0) {
      await this.balanceModel.deleteOne({ _id: doc._id }).session(session ?? null);
    } else {
      doc.amountCents = newAmt;
      await doc.save({ session });
    }
  }
}