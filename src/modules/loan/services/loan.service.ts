// Loans between two housemates (see ../loan.model.ts). In short:
//   1. The lender adds it ("I lent Cara $1,000"). It counts for nothing until Cara confirms it.
//   2. Cara confirms it (now it's a loan) or says it isn't right (the lender can change it and send it again,
//      or cancel it).
//   3. Paying back, in as many parts as they like:
//        - Cara says they paid some back; the lender accepts it before it counts (like settling up), or
//        - the lender records "Cara paid me back" (counts at once: the person owed saying so is enough).
//      Paid back in full, it's done. The lender can also let the rest go ("Forget the rest").
// With a pay-back-by date, the borrower gets one reminder from 2 days before it (reminderCron).
// Only the lender and the borrower can see or touch a loan. Nothing here reads or writes costs, balances,
// goals or spending: a loan never changes "who pays who". Both people hear about every step.
import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DateTime } from 'luxon';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { House } from 'src/modules/house/house.model';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { addDays, isDayKey, PAY_TZ, todayKey } from 'src/modules/income/pay-schedule';
import { User } from 'src/modules/users/user/users.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { toCents } from 'src/utils';
import { LOAN_STATUS, Loan, PAYBACK_STATUS } from '../loan.model';
import { AddLoanDto, EditLoanDto, PaybackDto } from '../loan.validation';

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dollars = (cents: number) => Number(((cents || 0) / 100).toFixed(2));
const oid = (id: any) => new Types.ObjectId(String(id?._id ?? id));
/** Paid back or forgiven loans still show for this long */
const CLOSED_SHOWN_DAYS = 30;
const MAX_YEARS_AHEAD = 5;
/** The pay-back-by reminder goes out this many days ahead (or straight away if the date is nearer) */
const REMIND_DAYS_BEFORE = 2;
/** Reminders wait until the morning */
const REMIND_FROM_HOUR = 9;
/** Loans from one person to another still waiting to be confirmed (or turned down) at once */
const MAX_UNCONFIRMED_PER_PAIR = 5;
/** Steps that send the other person a notification and can be repeated (send, change, cancel, payback, take back),
 *  per person: enough for anyone, but nobody can flood a housemate with notifications */
const MAX_SENDS = 20;
const SENDS_WINDOW_MS = 10 * 60_000;

type LoanDoc = Loan & { _id: Types.ObjectId };

@Injectable()
export class LoanService {
    constructor(
        @InjectModel(Loan.name) private readonly loanModel: Model<Loan>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        private readonly notify: NotificationService,
    ) { }

    private readonly logger = new Logger(LoanService.name);

    /** When each person last did a step that notifies the other one (kept in memory; a restart clears it) */
    private readonly sends = new Map<string, number[]>();

    private recentSends(user: IUser) {
        const key = String(user._id);
        const since = Date.now() - SENDS_WINDOW_MS;
        const times = (this.sends.get(key) ?? []).filter((t) => t > since);
        if (times.length) this.sends.set(key, times);
        else this.sends.delete(key);
        return times;
    }

    /** Before sending or changing something: refused once someone has done a lot of these just now.
     *  Taking something back (cancel) is never refused, but it counts. */
    private checkSends(user: IUser) {
        if (this.recentSends(user).length >= MAX_SENDS) {
            throw new Error("You've made a lot of loan changes just now. Wait a few minutes and try again.");
        }
    }

    private countSend(user: IUser) {
        const times = this.recentSends(user);
        times.push(Date.now());
        this.sends.set(String(user._id), times);
    }

    /* ------------------------------ reminders ------------------------------ */

    /**
     * Every hour, from 9am: "$700.00 to Ava by Friday". Once per loan, to the borrower, when the pay-back-by
     * date is 2 days away or nearer and it isn't paid back yet. Changing the date sends a new one
     * (edit sets remindedAt back to null). A date that has already gone by gets none.
     */
    @Cron('15 * * * *')
    async reminderCron() {
        try {
            if (DateTime.now().setZone(PAY_TZ).hour < REMIND_FROM_HOUR) return;
            await this.sendReminders();
        } catch (e: any) {
            this.logger.error(`loan reminder cron failed: ${e?.message ?? e}`, e?.stack);
        }
    }

    /** The reminder run itself (the cron's hour check aside). Returns how many were sent. */
    async sendReminders() {
        const today = todayKey();
        const due = await this.loanModel
            .find({ status: LOAN_STATUS.active, remindedAt: null, dueDate: { $gte: today, $lte: addDays(today, REMIND_DAYS_BEFORE) } })
            .populate('lender', 'name')
            .lean();
        let sent = 0;
        for (const loan of due) {
            // mark first, so a slow push (or a second server) never reminds twice
            const claimed = await this.loanModel.updateOne({ _id: loan._id, remindedAt: null, status: LOAN_STATUS.active }, { $set: { remindedAt: new Date() } });
            if (!claimed.modifiedCount) continue;
            const left = this.left(loan);
            if (left <= 0) continue;
            this.notify.loanReminder(loan.borrower, String((loan.lender as any)?.name ?? ''), left, String(loan.dueDate), today);
            sent++;
        }
        if (sent) this.logger.log(`Sent ${sent} loan reminder(s) for ${today}`);
        return sent;
    }

    /* ------------------------------ helpers ------------------------------ */

    private async bothInHouse(houseId: any, a: Types.ObjectId, b: Types.ObjectId) {
        const house = await this.houseModel.findOne({ _id: oid(houseId), members: { $all: [a, b] } }).select('_id').lean();
        return !!house;
    }

    private async nameOf(id: any) {
        const u = await this.userModel.findById(oid(id)).select('name').lean();
        return String(u?.name ?? '').trim().split(/\s+/)[0] || 'them';
    }

    private checkDueDate(day: string | null | undefined) {
        if (day === undefined || day === null) return;
        const today = todayKey();
        if (!isDayKey(day)) throw new Error('The date must look like 2027-03-01');
        if (day < today) throw new Error('Pick today or a later date');
        if (day > addDays(today, 366 * MAX_YEARS_AHEAD)) throw new Error('Pick a date within 5 years');
    }

    /** A loan in my house where I'm the lender or the borrower (as asked) */
    private async mine(id: string, user: IUser, role: 'lender' | 'borrower'): Promise<LoanDoc> {
        if (!Types.ObjectId.isValid(id) || !user.house) throw new Error('Loan not found');
        const loan = await this.loanModel.findOne({ _id: oid(id), house: oid(user.house), [role]: oid(user._id) }).lean<LoanDoc>();
        if (!loan) throw new Error('Loan not found');
        return loan;
    }

    private left(loan: Pick<Loan, 'amountCents' | 'paidCents' | 'forgivenCents'>) {
        return Math.max(0, loan.amountCents - (loan.paidCents || 0) - (loan.forgivenCents || 0));
    }

    /** A closed loan can't still have a payback waiting: those are turned down */
    private async closeWaitingPaybacks(id: Types.ObjectId) {
        await this.loanModel.updateOne(
            { _id: id },
            { $set: { 'paybacks.$[w].status': PAYBACK_STATUS.rejected, 'paybacks.$[w].respondedAt': new Date() } },
            { arrayFilters: [{ 'w.status': PAYBACK_STATUS.waiting }] },
        );
    }

    /** A loan as one of its two people sees it */
    private shape(loan: any, me: Types.ObjectId) {
        const lending = me.equals(loan.lender?._id ?? loan.lender);
        const other = lending ? loan.borrower : loan.lender;
        const left = this.left(loan);
        return {
            _id: loan._id,
            role: lending ? 'lender' : 'borrower',
            other: { _id: other?._id ?? other, name: String(other?.name ?? '') },
            status: loan.status,
            amountCents: loan.amountCents,
            amount: dollars(loan.amountCents),
            paidCents: loan.paidCents || 0,
            paid: dollars(loan.paidCents),
            forgivenCents: loan.forgivenCents || 0,
            forgiven: dollars(loan.forgivenCents),
            leftCents: left,
            left: dollars(left),
            note: loan.note ?? null,
            dueDate: loan.dueDate ?? null,
            createdAt: loan.createdAt,
            respondedAt: loan.respondedAt ?? null,
            closedAt: loan.closedAt ?? null,
            ...(lending && loan.clientId ? { clientId: loan.clientId } : {}),
            paybacks: (loan.paybacks ?? [])
                .map((p: any) => ({
                    _id: p._id,
                    amountCents: p.amountCents,
                    amount: dollars(p.amountCents),
                    date: p.date,
                    status: p.status,
                    note: p.note ?? null,
                    byMe: me.equals(p.addedBy),
                    respondedAt: p.respondedAt ?? null,
                }))
                .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        };
    }

    private async one(id: Types.ObjectId, me: Types.ObjectId) {
        const loan = await this.loanModel.findById(id).populate('lender', 'name').populate('borrower', 'name').lean();
        if (!loan) throw new Error('Loan not found');
        return this.shape(loan, me);
    }

    /* ------------------------------ reading ------------------------------ */

    /** My loans in this house: what I lent and what I borrowed (paid back ones for 30 days) */
    async list(user: IUser) {
        if (!user.house) return { lent: [], borrowed: [] };
        const me = oid(user._id);
        const house = oid(user.house);
        const since = new Date(Date.now() - CLOSED_SHOWN_DAYS * 86_400_000);
        const shown = {
            $or: [
                { status: { $in: [LOAN_STATUS.waiting, LOAN_STATUS.declined, LOAN_STATUS.active] } },
                { status: { $in: [LOAN_STATUS.repaid, LOAN_STATUS.forgiven] }, closedAt: { $gte: since } },
            ],
        };
        const [lent, borrowed] = await Promise.all([
            this.loanModel.find({ house, lender: me, ...shown }).sort({ createdAt: -1 }).populate('lender', 'name').populate('borrower', 'name').lean(),
            // A loan the borrower said isn't right is the lender's to fix: it's off the borrower's list
            this.loanModel
                .find({ house, borrower: me, status: { $ne: LOAN_STATUS.declined }, ...shown })
                .sort({ createdAt: -1 })
                .populate('lender', 'name')
                .populate('borrower', 'name')
                .lean(),
        ]);
        return { lent: lent.map((l) => this.shape(l, me)), borrowed: borrowed.map((l) => this.shape(l, me)) };
    }

    /* ------------------------------ the lender ------------------------------ */

    /** "I lent Cara $1,000": sent to Cara to confirm */
    async add(body: AddLoanDto, user: IUser) {
        const lender = oid(user._id);
        if (!user.house) throw new Error('Join a house to lend money to a housemate.');
        if (body.clientId) {
            const repeat = await this.loanModel.findOne({ lender, clientId: body.clientId }).select('_id').lean();
            if (repeat) return this.one(repeat._id, lender);
        }
        const borrower = oid(body.borrower);
        if (lender.equals(borrower)) throw new Error("You can't lend money to yourself.");
        if (!(await this.bothInHouse(user.house, lender, borrower))) {
            throw new Error("That person isn't in the house any more. Refresh and try again.");
        }
        const amountCents = toCents(body.amount);
        if (amountCents <= 0) throw new Error('Invalid request');
        this.checkDueDate(body.dueDate);
        this.checkSends(user);
        const unconfirmed = await this.loanModel.countDocuments({ lender, borrower, status: { $in: [LOAN_STATUS.waiting, LOAN_STATUS.declined] } });
        if (unconfirmed >= MAX_UNCONFIRMED_PER_PAIR) {
            const name = await this.nameOf(borrower);
            throw new Error(`${name} already has ${MAX_UNCONFIRMED_PER_PAIR} loans from you that aren't confirmed. Wait for them to answer, or cancel one.`);
        }

        let doc;
        try {
            doc = await this.loanModel.create({
                house: oid(user.house),
                lender,
                borrower,
                amountCents,
                note: body.notes?.trim() || null,
                dueDate: body.dueDate ?? null,
                status: LOAN_STATUS.waiting,
                ...(body.clientId ? { clientId: body.clientId } : {}),
            });
        } catch (err: any) {
            // The same add arrived twice at the same moment: the other one made it
            if (err?.code === 11000 && body.clientId) {
                const other = await this.loanModel.findOne({ lender, clientId: body.clientId }).select('_id').lean();
                if (other) return this.one(other._id, lender);
            }
            throw err;
        }
        this.countSend(user);
        this.notify.loanAdded(user, borrower, amountCents);
        return this.one(doc._id, lender);
    }

    /** The lender changes a loan Cara hasn't confirmed (or said isn't right): it goes to Cara again */
    async edit(id: string, body: EditLoanDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        if (loan.status !== LOAN_STATUS.waiting && loan.status !== LOAN_STATUS.declined) {
            throw new Error("This loan is already confirmed, so it can't be changed.");
        }
        this.checkSends(user);
        const set: Record<string, unknown> = { status: LOAN_STATUS.waiting, respondedAt: null };
        if (body.amount !== undefined && body.amount !== null) {
            const cents = toCents(body.amount);
            if (cents <= 0) throw new Error('Invalid request');
            set.amountCents = cents;
        }
        if (body.notes !== undefined) set.note = body.notes?.trim() || null;
        if (body.dueDate !== undefined) {
            this.checkDueDate(body.dueDate);
            set.dueDate = body.dueDate;
            set.remindedAt = null;
        }
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: { $in: [LOAN_STATUS.waiting, LOAN_STATUS.declined] } },
            { $set: set },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.countSend(user);
        this.notify.loanChanged(user, loan.borrower, loan.amountCents, updated.amountCents, loan.status === LOAN_STATUS.declined);
        return this.one(loan._id, me);
    }

    /** The lender takes back a loan Cara hasn't confirmed (a confirmed one uses "Forget the rest") */
    async cancel(id: string, user: IUser) {
        const loan = await this.mine(id, user, 'lender');
        const gone = await this.loanModel.findOneAndDelete({ _id: loan._id, status: { $in: [LOAN_STATUS.waiting, LOAN_STATUS.declined] } });
        if (!gone) throw new Error('This loan is confirmed. To let the rest go, choose Forget the rest.');
        if (gone.status === LOAN_STATUS.waiting) {
            this.countSend(user);
            this.notify.loanCancelled(user, loan.borrower, loan.amountCents);
        }
    }

    /** "Cara paid me back $200": counts at once */
    async recordPayback(id: string, body: PaybackDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        if (loan.status !== LOAN_STATUS.active) throw new Error(this.notActive(loan.status));
        const cents = toCents(body.amount);
        const left = this.left(loan);
        if (cents <= 0) throw new Error('Invalid request');
        if (cents > left) throw new Error(`That's more than what's left (${money(left)}).`);
        const full = cents === left;
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.active, paidCents: loan.paidCents || 0 },
            {
                $push: { paybacks: { amountCents: cents, date: new Date(), status: PAYBACK_STATUS.accepted, note: body.notes?.trim() || null, addedBy: me, respondedAt: new Date() } },
                $inc: { paidCents: cents },
                ...(full ? { $set: { status: LOAN_STATUS.repaid, closedAt: new Date() } } : {}),
            },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        if (full) await this.closeWaitingPaybacks(loan._id);
        this.notify.loanPaybackRecorded(user, loan.borrower, cents, left - cents);
        return this.one(loan._id, me);
    }

    /** The lender accepts a payback Cara says they made */
    async acceptPayback(id: string, paybackId: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        const pb = (loan.paybacks ?? []).find((p) => String(p._id) === paybackId && p.status === PAYBACK_STATUS.waiting);
        if (!pb || loan.status !== LOAN_STATUS.active) throw new Error('This payback is no longer waiting for you. Refresh and try again.');
        const left = this.left(loan);
        if (pb.amountCents > left) {
            const name = await this.nameOf(loan.borrower);
            throw new Error(`Only ${money(left)} is left on this loan. Reject this one and ask ${name} to send the right amount.`);
        }
        const full = pb.amountCents === left;
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.active, paidCents: loan.paidCents || 0, paybacks: { $elemMatch: { _id: pb._id, status: PAYBACK_STATUS.waiting } } },
            {
                $set: {
                    'paybacks.$.status': PAYBACK_STATUS.accepted,
                    'paybacks.$.respondedAt': new Date(),
                    ...(full ? { status: LOAN_STATUS.repaid, closedAt: new Date() } : {}),
                },
                $inc: { paidCents: pb.amountCents },
            },
            { new: true },
        );
        if (!updated) throw new Error('This payback is no longer waiting for you. Refresh and try again.');
        this.notify.loanPaybackAccepted(user, loan.borrower, pb.amountCents, left - pb.amountCents);
        return this.one(loan._id, me);
    }

    /** The lender didn't get that payback: it doesn't count; Cara can send another */
    async rejectPayback(id: string, paybackId: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, paybacks: { $elemMatch: { _id: oid(paybackId), status: PAYBACK_STATUS.waiting } } },
            { $set: { 'paybacks.$.status': PAYBACK_STATUS.rejected, 'paybacks.$.respondedAt': new Date() } },
            { new: true },
        );
        if (!updated) throw new Error('This payback is no longer waiting for you. Refresh and try again.');
        const pb = updated.paybacks.find((p) => String(p._id) === paybackId);
        this.notify.loanPaybackRejected(user, loan.borrower, pb?.amountCents ?? 0);
        return this.one(loan._id, me);
    }

    /** The lender takes away a payback that counted (entered by mistake): that amount is owed again */
    async removePayback(id: string, paybackId: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        const pb = (loan.paybacks ?? []).find((p) => String(p._id) === paybackId && p.status === PAYBACK_STATUS.accepted);
        if (!pb) throw new Error('Payback not found');
        if (loan.status !== LOAN_STATUS.active && loan.status !== LOAN_STATUS.repaid) {
            throw new Error("The rest of this loan was let go, so its paybacks can't be changed.");
        }
        if (!(await this.bothInHouse(user.house, me, oid(loan.borrower)))) {
            throw new Error(`${await this.nameOf(loan.borrower)} isn't in the house any more.`);
        }
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: { $in: [LOAN_STATUS.active, LOAN_STATUS.repaid] }, paidCents: loan.paidCents || 0, 'paybacks._id': pb._id },
            { $pull: { paybacks: { _id: pb._id } }, $inc: { paidCents: -pb.amountCents }, $set: { status: LOAN_STATUS.active, closedAt: null } },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.notify.loanPaybackRemoved(user, loan.borrower, pb.amountCents);
        return this.one(loan._id, me);
    }

    /** "Forget the rest": the lender lets what's left go, and the loan is done */
    async forgive(id: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'lender');
        if (loan.status !== LOAN_STATUS.active) throw new Error(this.notActive(loan.status));
        const left = this.left(loan);
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.active, paidCents: loan.paidCents || 0 },
            { $set: { status: LOAN_STATUS.forgiven, forgivenCents: left, closedAt: new Date() } },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        await this.closeWaitingPaybacks(loan._id);
        this.notify.loanForgiven(user, loan.borrower, left);
        return this.one(loan._id, me);
    }

    /* ------------------------------ the borrower ------------------------------ */

    /** Cara says the loan is right: now it's a loan */
    async confirm(id: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'borrower');
        if (!(await this.bothInHouse(user.house, oid(loan.lender), me))) {
            throw new Error(`${await this.nameOf(loan.lender)} isn't in the house any more.`);
        }
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.waiting },
            { $set: { status: LOAN_STATUS.active, respondedAt: new Date() } },
            { new: true },
        );
        if (!updated) throw new Error('This loan is no longer waiting for you. Refresh and try again.');
        this.notify.loanConfirmed(user, loan.lender, loan.amountCents);
        return this.one(loan._id, me);
    }

    /** Cara says it isn't right: the lender can change it and send it again, or cancel it */
    async decline(id: string, user: IUser) {
        const loan = await this.mine(id, user, 'borrower');
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.waiting },
            { $set: { status: LOAN_STATUS.declined, respondedAt: new Date() } },
            { new: true },
        );
        if (!updated) throw new Error('This loan is no longer waiting for you. Refresh and try again.');
        this.notify.loanDeclined(user, loan.lender, loan.amountCents);
    }

    /** "I paid back $200": the lender accepts it before it counts. One waiting at a time. */
    async askPayback(id: string, body: PaybackDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'borrower');
        if (loan.status !== LOAN_STATUS.active) throw new Error(this.notActive(loan.status));
        const lenderName = await this.nameOf(loan.lender);
        const waiting = (loan.paybacks ?? []).find((p) => p.status === PAYBACK_STATUS.waiting);
        if (waiting) throw new Error(`${lenderName} hasn't answered your ${money(waiting.amountCents)} payback yet. Cancel that one to send a different amount.`);
        const cents = toCents(body.amount);
        const left = this.left(loan);
        if (cents <= 0) throw new Error('Invalid request');
        if (cents > left) throw new Error(`That's more than you owe ${lenderName} on this loan (${money(left)}).`);
        this.checkSends(user);
        const updated = await this.loanModel.findOneAndUpdate(
            // a second tap at the same moment finds one already waiting
            { _id: loan._id, status: LOAN_STATUS.active, paybacks: { $not: { $elemMatch: { status: PAYBACK_STATUS.waiting } } } },
            { $push: { paybacks: { amountCents: cents, date: new Date(), status: PAYBACK_STATUS.waiting, note: body.notes?.trim() || null, addedBy: me } } },
            { new: true },
        );
        if (!updated) throw new Error(`You already sent ${lenderName} a payback. Refresh and try again.`);
        this.countSend(user);
        this.notify.loanPaybackSent(user, loan.lender, cents);
        return this.one(loan._id, me);
    }

    /** Cara takes back a payback that hasn't counted (waiting, or turned down) */
    async cancelPayback(id: string, paybackId: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user, 'borrower');
        const pb = (loan.paybacks ?? []).find((p) => String(p._id) === paybackId && me.equals(p.addedBy));
        if (!pb || pb.status === PAYBACK_STATUS.accepted) throw new Error("This payback already counted, so it can't be taken back.");
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, paybacks: { $elemMatch: { _id: pb._id, status: { $ne: PAYBACK_STATUS.accepted } } } },
            { $pull: { paybacks: { _id: pb._id } } },
            { new: true },
        );
        if (!updated) throw new Error("This payback already counted, so it can't be taken back.");
        if (pb.status === PAYBACK_STATUS.waiting) {
            this.countSend(user);
            this.notify.loanPaybackCancelled(user, loan.lender, pb.amountCents);
        }
        return this.one(loan._id, me);
    }

    private notActive(status: string) {
        if (status === LOAN_STATUS.waiting) return "This loan hasn't been confirmed yet.";
        if (status === LOAN_STATUS.declined) return 'This loan was turned down.';
        if (status === LOAN_STATUS.repaid) return 'This loan is already paid back.';
        if (status === LOAN_STATUS.forgiven) return 'The rest of this loan was let go.';
        return 'Invalid request';
    }
}
