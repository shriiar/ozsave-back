// Settling up works as a request:
//   1. The person who owes money says they paid (a request). Balances don't change yet.
//   2. The person being paid accepts it (now the balance changes) or rejects it.
//   3. A pending or rejected request is still the payer's: they can change the amount
//      and send it again, or cancel it. Only one open request per pair at a time.
// Or the person being paid records it themselves ("Ben paid me $40"): that counts straight away,
// as they're the one who got the money. Not while the payer's own request is waiting for them.
// Both people get a notification at every step.
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { formerMembers, isExitLocked, joinNames } from 'src/modules/house/services/house-exit.helper';
import { Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import { BalanceService } from 'src/modules/balance/services/balance.service';
import { House } from 'src/modules/house/house.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { User } from 'src/modules/users/user/users.model';
import { AddSettlementDto, EditSettlementDto, ReceivedSettlementDto } from '../settlement.validation';
import { addDays, isDayKey, todayKey } from 'src/modules/income/pay-schedule';
import { toCents } from 'src/utils';
import { inTransaction } from 'src/common/utils/transaction';
import { SETTLEMENT_STATUS, Settlement } from '../settlement.model';
import { Balance } from 'src/modules/balance/balance.model';

const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
const oid = (id: any) => new Types.ObjectId(String(id?._id ?? id));

/** Settling up is between housemates: someone with no house has nothing to settle (a 400, not a crash) */
const needHouse = (user: IUser) => {
    if (!user.house) throw new Error("You're not in a house.");
};

@Injectable()
export class SettlementService {

    constructor(
        @InjectModel(Settlement.name) private readonly settlementModel: Model<Settlement>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(Balance.name) private readonly balanceModel: Model<Balance>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectConnection() private readonly connection: mongoose.Connection,
        private readonly balanceService: BalanceService,
        private readonly notify: NotificationService,
    ) { }

    /* ------------------------------ helpers ------------------------------ */

    private async bothInHouse(houseId: any, a: Types.ObjectId, b: Types.ObjectId, session?: ClientSession) {
        const house = await this.houseModel
            .findOne({ _id: oid(houseId), members: { $all: [a, b] } })
            .select('_id')
            .session(session ?? null)
            .lean();
        return !!house;
    }

    /** What `from` still owes `to` in this house, in cents */
    private async owedCents(houseId: any, from: Types.ObjectId, to: Types.ObjectId, session?: ClientSession) {
        const bal = await this.balanceModel.findOne({ house: oid(houseId), from, to }).session(session ?? null).lean();
        return Number(bal?.amountCents ?? 0);
    }

    private async nameOf(id: any) {
        const u = await this.userModel.findById(oid(id)).select('name').lean();
        return String(u?.name ?? '').trim().split(/\s+/)[0] || 'them';
    }

    private checkAmount(amount: number, owed: number, toName: string) {
        const cents = toCents(amount);
        if (cents <= 0) throw new Error('Invalid request');
        if (owed <= 0) throw new Error(`You don't owe ${toName} anything right now.`);
        if (cents > owed) throw new Error(`That's more than you owe ${toName} (${money(owed)}).`);
        return cents;
    }

    /** The day it was paid: today when not given; never in the future or more than a year back */
    private paidOn(day: string | undefined) {
        if (!day) return new Date();
        const today = todayKey();
        if (!isDayKey(day)) throw new Error('The date must look like 2027-03-01');
        if (day > today) throw new Error("A payment can't be in the future");
        if (day < addDays(today, -366)) throw new Error('Pick a date within the last year');
        return day === today ? new Date() : new Date(`${day}T12:00:00Z`);
    }

    /* ------------------------------ requests ------------------------------ */

    /** The payer says they paid: makes a request for the other person to accept. */
    async addSettlement(body: AddSettlementDto, user: IUser) {
        needHouse(user);
        const fromUser = oid(user._id);
        const toUser = oid(body.payTo);
        if (fromUser.equals(toUser)) throw new Error('Invalid request');
        if (!(await this.bothInHouse(user.house, fromUser, toUser))) {
            throw new Error("That person isn't in the house any more. Refresh and try again.");
        }

        const toName = await this.nameOf(toUser);
        const open = await this.settlementModel.findOne({ fromUser, toUser, open: true }).lean();
        if (open) {
            throw new Error(`You already sent ${toName} a payment of ${money(open.amountCents)}. Change that one instead.`);
        }
        const amountCents = this.checkAmount(body.amount, await this.owedCents(user.house, fromUser, toUser), toName);

        let doc;
        try {
            doc = await this.settlementModel.create({
                house: oid(user.house),
                fromUser,
                toUser,
                amountCents,
                date: this.paidOn(body.date),
                note: body.notes?.trim() || null,
                status: SETTLEMENT_STATUS.pending,
                open: true,
                addedBy: fromUser,
                updatedBy: fromUser,
            });
        } catch (err) {
            // two taps at once: the unique index lets only one through
            if (err?.code === 11000) throw new Error(`You already sent ${toName} a payment. Change that one instead.`);
            throw err;
        }

        this.notify.settlementRequested(user, toUser, amountCents);
        return doc;
    }

    /** The payer changes a pending or rejected request; it goes back to pending. */
    async editSettlement(settlementId: string, body: EditSettlementDto, user: IUser) {
        needHouse(user);
        const me = oid(user._id);
        const s = await this.settlementModel.findOne({ _id: oid(settlementId), house: oid(user.house), fromUser: me });
        if (!s) throw new Error('Invalid request');
        if (!s.open) throw new Error(`This payment is already confirmed, so it can't be changed.`);

        const toName = await this.nameOf(s.toUser);
        const before = s.amountCents;
        const set: Record<string, any> = { status: SETTLEMENT_STATUS.pending, respondedAt: null, updatedBy: me };
        if (body.amount !== undefined && body.amount !== null) {
            set.amountCents = this.checkAmount(body.amount, await this.owedCents(user.house, me, s.toUser as any), toName);
        }
        if (body.notes !== undefined) set.note = body.notes?.trim() || null;
        if (body.date !== undefined) set.date = this.paidOn(body.date);
        const wasRejected = s.status === SETTLEMENT_STATUS.rejected;

        // Written only if it's still the open request we read: if they accepted it in the same instant, the
        // accepted payment keeps the amount it was accepted at (before, the new amount was written over it,
        // so the history and the balance disagreed)
        const saved = await this.settlementModel.findOneAndUpdate(
            { _id: s._id, open: true, status: s.status, amountCents: before },
            { $set: set },
            { new: true },
        );
        if (!saved) throw new Error(`${toName} just answered this payment, so it can't be changed. Pull down to refresh.`);

        this.notify.settlementResent(user, saved.toUser as any, before, saved.amountCents, wasRejected);
        return saved;
    }

    /**
     * The payer cancels a pending or rejected request, or removes a confirmed payment
     * (which puts that amount back on what they owe).
     */
    async deleteSettlement(settlementId: string, user: IUser) {
        needHouse(user);
        const me = oid(user._id);
        const existing = await this.settlementModel.findOne({ _id: oid(settlementId), house: oid(user.house), fromUser: me }).lean();
        if (!existing) throw new Error('Invalid request');

        // a request that never counted: just take it away
        if (existing.open) {
            await this.settlementModel.deleteOne({ _id: existing._id, open: true });
            if (existing.status === SETTLEMENT_STATUS.pending) this.notify.settlementCancelled(user, existing.toUser as any, existing.amountCents);
            return;
        }

        const deleted = await inTransaction(this.connection, async (session) => {
            const houseDoc = await this.houseModel.findById(user.house).select({ members: 1 }).session(session).lean();
            const gone = await formerMembers(this.connection, (houseDoc?.members ?? []) as Types.ObjectId[], [existing.fromUser as any, existing.toUser as any], session);
            if (gone.length) throw new Error(`${joinNames(gone)} ${gone.length === 1 ? 'has' : 'have'} left the house, so this payment can't be deleted any more.`);
            if (isExitLocked(existing)) throw new Error("One of you left the house and what was owed became a loan, so this payment can't be deleted any more.");

            const deleted = await this.settlementModel.findOneAndDelete({ _id: existing._id }).session(session);
            if (!deleted) throw new Error('Invalid request');
            await this.balanceService.applyForRemove(
                { house: deleted.house, paidBy: deleted.fromUser, sharedBy: [deleted.toUser] as any, amountCents: deleted.amountCents },
                session,
            );
            await this.balanceService.compactHouseBalances(user.house, session);
            return deleted;
        });
        this.notify.settlementDeleted(user, deleted.toUser as any, Number(deleted.amountCents));
    }

    /* ---------------------- the person being paid ---------------------- */

    /** Accepting is what changes the balance. */
    async acceptSettlement(settlementId: string, user: IUser) {
        needHouse(user);
        const me = oid(user._id);
        // Two taps at once, or a cost added at the same moment, clash; the clashing one is run again from the
        // start, and a second tap then finds the payment already accepted.
        const s = await inTransaction(this.connection, async (session) => {
            // claim it in one step so two taps can't both apply it
            const s = await this.settlementModel.findOneAndUpdate(
                { _id: oid(settlementId), house: oid(user.house), toUser: me, status: SETTLEMENT_STATUS.pending },
                { $set: { status: SETTLEMENT_STATUS.accepted, respondedAt: new Date(), updatedBy: me }, $unset: { open: 1 } },
                { new: true, session },
            );
            if (!s) throw new Error('This payment is no longer waiting for you. Refresh and try again.');

            const fromName = await this.nameOf(s.fromUser);
            if (!(await this.bothInHouse(user.house, s.fromUser as any, me, session))) {
                throw new Error(`${fromName} isn't in the house any more.`);
            }
            const owed = await this.owedCents(user.house, s.fromUser as any, me, session);
            if (s.amountCents > owed) {
                throw new Error(`${fromName} only owes you ${money(owed)} now. Reject this one and ask them to send the right amount.`);
            }

            await this.balanceService.applyForAdd(
                { house: s.house, paidBy: s.fromUser, sharedBy: [s.toUser] as any, amountCents: s.amountCents },
                session,
            );
            await this.balanceService.compactHouseBalances(user.house, session);
            return s;
        });
        this.notify.settlementAccepted(user, s.fromUser as any, s.amountCents);
        return s;
    }

    /** "Ben paid me $40": the person owed records it, and it counts straight away (no one to confirm it). */
    async recordReceived(body: ReceivedSettlementDto, user: IUser) {
        needHouse(user);
        const me = oid(user._id);
        const fromUser = oid(body.from);
        if (fromUser.equals(me)) throw new Error('Invalid request');
        const fromName = await this.nameOf(fromUser);
        const date = this.paidOn(body.date);
        const cents = toCents(body.amount);
        if (cents <= 0) throw new Error('Invalid request');

        const s = await inTransaction(this.connection, async (session) => {
            if (!(await this.bothInHouse(user.house, fromUser, me, session))) {
                // no name here: it would tell anyone the name behind any account id
                throw new Error("That person isn't in the house any more. Refresh and try again.");
            }
            // Their own "I paid you" waiting for me: answer that first, so the same money isn't counted twice
            const waiting = await this.settlementModel.findOne({ fromUser, toUser: me, status: SETTLEMENT_STATUS.pending }).session(session).lean();
            if (waiting) throw new Error(`${fromName} says they paid you ${money(waiting.amountCents)}. Accept it or turn it down first.`);
            const owed = await this.owedCents(user.house, fromUser, me, session);
            if (owed <= 0) throw new Error(`${fromName} doesn't owe you anything right now.`);
            if (cents > owed) throw new Error(`That's more than ${fromName} owes you (${money(owed)}).`);

            const [doc] = await this.settlementModel.create(
                [{
                    house: oid(user.house),
                    fromUser,
                    toUser: me,
                    amountCents: cents,
                    date,
                    note: body.notes?.trim() || null,
                    status: SETTLEMENT_STATUS.accepted,
                    addedBy: me,
                    updatedBy: me,
                    respondedAt: new Date(),
                }],
                { session },
            );
            await this.balanceService.applyForAdd(
                { house: doc.house, paidBy: fromUser, sharedBy: [me] as any, amountCents: cents },
                session,
            );
            await this.balanceService.compactHouseBalances(user.house, session);
            return doc;
        });
        this.notify.settlementRecorded(user, fromUser, s.amountCents);
        return s;
    }

    /** Rejecting leaves balances alone; the payer can change it and send it again, or cancel it. */
    async rejectSettlement(settlementId: string, user: IUser) {
        needHouse(user);
        const me = oid(user._id);
        const s = await this.settlementModel.findOneAndUpdate(
            { _id: oid(settlementId), house: oid(user.house), toUser: me, status: SETTLEMENT_STATUS.pending },
            { $set: { status: SETTLEMENT_STATUS.rejected, respondedAt: new Date(), updatedBy: me } },
            { new: true },
        );
        if (!s) throw new Error('This payment is no longer waiting for you. Refresh and try again.');
        this.notify.settlementRejected(user, s.fromUser as any, s.amountCents);
        return s;
    }

    /** Requests waiting for me, and my own requests that are still open. */
    async myRequests(user: IUser) {
        if (!user.house) return { incoming: [], outgoing: [] };
        const me = oid(user._id);
        const house = oid(user.house);
        const [incoming, outgoing] = await Promise.all([
            this.settlementModel.find({ house, toUser: me, status: SETTLEMENT_STATUS.pending }).sort({ updatedAt: -1 })
                .populate('fromUser', 'name').lean(),
            this.settlementModel.find({ house, fromUser: me, open: true }).sort({ updatedAt: -1 })
                .populate('toUser', 'name').lean(),
        ]);
        const shape = (s: any, otherKey: 'fromUser' | 'toUser') => ({
            _id: s._id,
            status: s.status,
            amountCents: s.amountCents,
            amount: Number((s.amountCents / 100).toFixed(2)),
            note: s.note ?? null,
            /** the day it was paid */
            date: s.date ?? null,
            sentAt: s.updatedAt,
            respondedAt: s.respondedAt ?? null,
            other: { _id: s[otherKey]?._id ?? s[otherKey], name: s[otherKey]?.name ?? '' },
        });
        return {
            incoming: incoming.map((s) => shape(s, 'fromUser')),
            outgoing: outgoing.map((s) => shape(s, 'toUser')),
        };
    }
}
