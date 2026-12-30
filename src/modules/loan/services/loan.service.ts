// Loans (see ../loan.model.ts). In short:
//   1. Someone adds a loan: "I lent Cara $1,000" or "I borrowed $50 from Mum". It counts straight away.
//      Cara (a housemate) sees it and gets a notification; Mum isn't in the app, so only the person who
//      added it sees that one.
//   2. Only the person who added it can change the total, note or date, or delete it. The other person
//      can tell them it's wrong (a message, nothing more).
//   3. Payments count as soon as they're added, by either person. Each person can change or delete their
//      own; the person who added the loan can change or delete any. Never more than what's left.
//      Paid back in full, the loan is done; a change that leaves money owed opens it again.
// With a pay-back-by date, one reminder goes out from 2 days before it: to the borrower, or to the person
// who added it when the borrower isn't in the app (reminderCron).
// Nothing here reads or writes costs, balances, goals or spending: a loan never changes "who owes whom".
// Loans don't belong to a house: they stay for both people when one leaves, and work with no house at all.
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { DateTime } from 'luxon';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { House } from 'src/modules/house/house.model';
import { splitSharedLoan } from '../loan-split.helper';
import { NotificationService } from 'src/modules/notification/services/notification.service';
import { addDays, isDayKey, PAY_TZ, todayKey } from 'src/modules/income/pay-schedule';
import { User } from 'src/modules/users/user/users.model';
import { IUser } from 'src/modules/users/user/users.interface';
import { toCents } from 'src/utils';
import { LOAN_STATUS, Loan, PAYBACK_STATUS } from '../loan.model';
import { AddLoanDto, EditLoanDto, EditPaybackDto, PaybackDto, WrongDto } from '../loan.validation';

const money = (cents: number) => `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const dollars = (cents: number) => Number(((cents || 0) / 100).toFixed(2));
const oid = (id: any) => new Types.ObjectId(String(id?._id ?? id));
const same = (a: any, b: any) => !!a && !!b && String(a?._id ?? a) === String(b?._id ?? b);
/** Paid back loans still show for this long */
const CLOSED_SHOWN_DAYS = 30;
const MAX_YEARS_AHEAD = 5;
/** The pay-back-by reminder goes out this many days ahead (or straight away if the date is nearer) */
const REMIND_DAYS_BEFORE = 2;
/** Reminders wait until the morning */
const REMIND_FROM_HOUR = 9;
/** Open loans between the same two people at once: plenty for anyone, but nobody can pile them on a housemate */
const MAX_OPEN_PER_PAIR = 20;
/** Open loans with people outside the app, per person */
const MAX_OPEN_OUTSIDE = 200;
/** Payments on one loan */
const MAX_PAYMENTS = 300;
/** Steps that send the other person a notification (add, change, delete, payments, "it's wrong"), per person:
 *  enough for anyone, but nobody can flood a housemate with notifications */
const MAX_SENDS = 20;
const SENDS_WINDOW_MS = 10 * 60_000;
const OPEN = [LOAN_STATUS.active];

type LoanDoc = Loan & { _id: Types.ObjectId };

@Injectable()
export class LoanService implements OnModuleInit {
    constructor(
        @InjectModel(Loan.name) private readonly loanModel: Model<Loan>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
        @InjectModel(User.name) private readonly userModel: Model<User>,
        private readonly notify: NotificationService,
    ) { }

    private readonly logger = new Logger(LoanService.name);

    /* ------------------------------ loans from before ------------------------------ */

    /**
     * Loans made before they counted straight away: once, at start-up (each step finds nothing the next time).
     *  - the lender added every one of them, so they're its owner
     *  - waiting to be confirmed: now a loan; turned down: gone (it never counted)
     *  - a payment waiting to be accepted counts now (up to what's left); a rejected one is gone
     */
    async onModuleInit() {
        try {
            const c = this.loanModel.collection;
            await c.updateMany({ owner: { $exists: false } }, [{ $set: { owner: '$lender' } }]);
            await c.deleteMany({ status: LOAN_STATUS.declined });
            await c.updateMany({ status: LOAN_STATUS.waiting }, { $set: { status: LOAN_STATUS.active } });
            const old = await c.find({ 'paybacks.status': { $in: [PAYBACK_STATUS.waiting, PAYBACK_STATUS.rejected] } }).toArray();
            for (const l of old) {
                let room = Math.max(0, (l.amountCents || 0) - (l.forgivenCents || 0));
                const kept: any[] = [];
                // oldest first, so the ones that already counted keep their place
                for (const p of [...(l.paybacks ?? [])].sort((a: any, b: any) => +new Date(a.date) - +new Date(b.date))) {
                    if (p.status === PAYBACK_STATUS.rejected) continue;
                    if (p.status === PAYBACK_STATUS.waiting && p.amountCents > room) continue;
                    room -= p.amountCents;
                    kept.push({ ...p, status: PAYBACK_STATUS.accepted });
                }
                const paid = kept.reduce((s, p) => s + p.amountCents, 0);
                const full = l.status === LOAN_STATUS.active && paid + (l.forgivenCents || 0) >= l.amountCents;
                await c.updateOne(
                    { _id: l._id },
                    { $set: { paybacks: kept, paidCents: paid, ...(full ? { status: LOAN_STATUS.repaid, closedAt: new Date() } : {}) } },
                );
            }
            // Leaving a house now splits loans with housemates into a copy each. Loans from before that, between
            // two people who aren't in the same house any more, split now (which house isn't known)
            const shared = await c.find({ lender: { $ne: null }, borrower: { $ne: null } }).toArray();
            if (shared.length) {
                const ids = [...new Set(shared.flatMap((l) => [String(l.lender), String(l.borrower)]))].map((id) => new Types.ObjectId(id));
                const people = await this.userModel.find({ _id: { $in: ids } }).select({ name: 1, house: 1 }).lean();
                const byId = new Map(people.map((p: any) => [String(p._id), p]));
                const names = new Map(people.map((p: any) => [String(p._id), String(p.name ?? '').trim() || 'Someone']));
                for (const l of shared) {
                    const a = byId.get(String(l.lender));
                    const b = byId.get(String(l.borrower));
                    const together = !!a?.house && !!b?.house && String(a.house) === String(b.house);
                    if (!together) await splitSharedLoan(this.loanModel.db, l, names, null);
                }
            }
            // Indexes from before: loans belonged to a house, and the lender's tag was unique per lender
            for (const name of ['loan_lender_clientId', 'house_1', 'house_1_lender_1_status_1', 'house_1_borrower_1_status_1']) {
                await c.dropIndex(name).catch(() => undefined);
            }
        } catch (e: any) {
            this.logger.error(`moving loans from before failed: ${e?.message ?? e}`, e?.stack);
        }
    }

    /* ------------------------------ too many at once ------------------------------ */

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

    /** Before something that notifies the other person: refused once someone has done a lot of these just now.
     *  Taking something away (deleting a loan or a payment) is never refused, but it counts. */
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
     * Every hour, from 9am: "Pay Ava back by Friday". Once per loan, when the pay-back-by date is 2 days away
     * or nearer and it isn't paid back yet. To the borrower; when the borrower isn't in the app ("I lent Mum"),
     * to the person who lent it instead. Changing the date sends a new one (edit sets remindedAt back to null).
     * A date that has already gone by gets none.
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
            .populate('borrower', 'name')
            .lean();
        let sent = 0;
        for (const loan of due as any[]) {
            // mark first, so a slow push (or a second server) never reminds twice
            const claimed = await this.loanModel.updateOne({ _id: loan._id, remindedAt: null, status: LOAN_STATUS.active }, { $set: { remindedAt: new Date() } });
            if (!claimed.modifiedCount) continue;
            const left = this.left(loan);
            if (left <= 0) continue;
            if (loan.borrower) {
                const lenderName = loan.lender ? String(loan.lender?.name ?? '') : String(loan.otherName ?? '');
                this.notify.loanReminder(loan.borrower._id ?? loan.borrower, lenderName, left, String(loan.dueDate), today);
            } else if (loan.lender) {
                this.notify.loanDueBack(loan.lender._id ?? loan.lender, String(loan.otherName ?? ''), left, String(loan.dueDate), today);
            } else continue;
            sent++;
        }
        if (sent) this.logger.log(`Sent ${sent} loan reminder(s) for ${today}`);
        return sent;
    }

    /* ------------------------------ helpers ------------------------------ */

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

    /** A payment's day: today unless given; never later than today, never more than 5 years ago */
    private paymentDate(day: string | undefined) {
        if (!day) return new Date();
        const today = todayKey();
        if (!isDayKey(day)) throw new Error('The date must look like 2027-03-01');
        if (day > today) throw new Error("A payment can't be in the future");
        if (day < addDays(today, -366 * MAX_YEARS_AHEAD)) throw new Error('Pick a date within the last 5 years');
        return day === today ? new Date() : new Date(`${day}T12:00:00Z`);
    }

    private cleanName(name: string | undefined) {
        const n = String(name ?? '').replace(/\s+/g, ' ').trim();
        if (!n) throw new Error('Type their name');
        if (n.length > 60) throw new Error('Keep the name under 60 characters');
        return n;
    }

    /** A loan I'm on (as the lender, the borrower or the person who added it) */
    private async mine(id: string, user: IUser): Promise<LoanDoc> {
        if (!Types.ObjectId.isValid(id)) throw new Error('Loan not found');
        const me = oid(user._id);
        const loan = await this.loanModel.findOne({ _id: oid(id), $or: [{ lender: me }, { borrower: me }, { owner: me }] }).lean<LoanDoc>();
        if (!loan) throw new Error('Loan not found');
        return loan;
    }

    /** A loan I added (the only kind I can change or delete) */
    private async owned(id: string, user: IUser): Promise<LoanDoc> {
        const loan = await this.mine(id, user);
        if (!same(loan.owner, user._id)) {
            const who = await this.nameOf(loan.owner);
            throw new Error(`${who} added this loan, so only ${who} can change it. You can tell them it's wrong.`);
        }
        return loan;
    }

    private left(loan: Pick<Loan, 'amountCents' | 'paidCents' | 'forgivenCents'>) {
        return Math.max(0, loan.amountCents - (loan.paidCents || 0) - (loan.forgivenCents || 0));
    }

    /** The other person on a loan when they're in the app (null for a loan with someone outside it) */
    private otherUser(loan: Pick<Loan, 'lender' | 'borrower'>, me: Types.ObjectId): Types.ObjectId | null {
        const other = same(loan.lender, me) ? loan.borrower : loan.lender;
        return other ? oid(other) : null;
    }

    /** status/closedAt for a paid total: paid in full closes it, anything left opens it again */
    private closeIfPaid(amountCents: number, paidCents: number, forgivenCents = 0) {
        return paidCents + forgivenCents >= amountCents
            ? { status: LOAN_STATUS.repaid, closedAt: new Date() }
            : { status: LOAN_STATUS.active, closedAt: null };
    }

    /** A loan as one of its people sees it */
    private shape(loan: any, me: Types.ObjectId) {
        const lending = same(loan.lender, me);
        const otherDoc = lending ? loan.borrower : loan.lender;
        const outside = !otherDoc;
        const mineToChange = same(loan.owner, me);
        const left = this.left(loan);
        const names = new Map<string, string>();
        if (loan.lender?._id) names.set(String(loan.lender._id), String(loan.lender.name ?? ''));
        if (loan.borrower?._id) names.set(String(loan.borrower._id), String(loan.borrower.name ?? ''));
        return {
            _id: loan._id,
            role: lending ? 'lender' : 'borrower',
            /** I added it: I can change the total, note and date, and delete it */
            mine: mineToChange,
            /** Someone outside the app: only I see it */
            outside,
            other: { _id: outside ? null : (otherDoc?._id ?? otherDoc), name: outside ? String(loan.otherName ?? '') : String(otherDoc?.name ?? '') },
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
            /** "Maple St": it came from that house when someone left it */
            fromHouse: loan.fromHouse ?? null,
            /** what was still owed in "who owes whom" when someone left, not money lent */
            leftover: !!loan.leftover,
            ...(mineToChange && loan.clientId ? { clientId: loan.clientId } : {}),
            paybacks: (loan.paybacks ?? [])
                .map((p: any) => {
                    const byMe = same(p.addedBy, me);
                    return {
                        _id: p._id,
                        amountCents: p.amountCents,
                        amount: dollars(p.amountCents),
                        date: p.date,
                        status: PAYBACK_STATUS.accepted,
                        note: p.note ?? null,
                        byMe,
                        byName: byMe ? '' : names.get(String(p.addedBy)) || String(loan.otherName ?? '') || '',
                        /** I can change or delete it: I added it, or I added the loan */
                        canChange: byMe || mineToChange,
                        respondedAt: p.respondedAt ?? null,
                    };
                })
                .sort((a: any, b: any) => new Date(b.date).getTime() - new Date(a.date).getTime()),
        };
    }

    private async one(id: Types.ObjectId, me: Types.ObjectId) {
        const loan = await this.loanModel.findById(id).populate('lender', 'name').populate('borrower', 'name').lean();
        if (!loan) throw new Error('Loan not found');
        return this.shape(loan, me);
    }

    /* ------------------------------ reading ------------------------------ */

    /** My loans: what I lent and what I borrowed (paid back ones for 30 days), house or not */
    async list(user: IUser) {
        const me = oid(user._id);
        const since = new Date(Date.now() - CLOSED_SHOWN_DAYS * 86_400_000);
        const shown = {
            $or: [
                { status: { $in: OPEN } },
                { status: { $in: [LOAN_STATUS.repaid, LOAN_STATUS.forgiven] }, closedAt: { $gte: since } },
            ],
        };
        const find = (who: 'lender' | 'borrower') =>
            this.loanModel.find({ [who]: me, ...shown }).sort({ createdAt: -1 }).populate('lender', 'name').populate('borrower', 'name').lean();
        const [lent, borrowed] = await Promise.all([find('lender'), find('borrower')]);
        return { lent: lent.map((l) => this.shape(l, me)), borrowed: borrowed.map((l) => this.shape(l, me)) };
    }

    /* ------------------------------ the loan ------------------------------ */

    /** "I lent Cara $1,000" / "I borrowed $50 from Mum": counts straight away */
    async add(body: AddLoanDto, user: IUser) {
        const me = oid(user._id);
        if (body.clientId) {
            const repeat = await this.loanModel.findOne({ owner: me, clientId: body.clientId }).select('_id').lean();
            if (repeat) return this.one(repeat._id, me);
        }
        const lent = (body.direction ?? 'lent') === 'lent';
        const personId = body.person ?? body.borrower;
        let other: Types.ObjectId | null = null;
        let otherName: string | null = null;
        if (personId) {
            other = oid(personId);
            if (me.equals(other)) throw new Error(lent ? "You can't lend money to yourself." : "You can't borrow money from yourself.");
            if (!user.house) throw new Error("You're not in a house, so type their name instead.");
            const together = await this.houseModel.findOne({ _id: oid(user.house), members: { $all: [me, other] } }).select('_id').lean();
            if (!together) throw new Error("That person isn't in your house any more. Refresh, or type their name instead.");
        } else {
            otherName = this.cleanName(body.name);
        }
        const amountCents = toCents(body.amount);
        if (amountCents <= 0) throw new Error('Invalid request');
        this.checkDueDate(body.dueDate);
        this.checkSends(user);
        if (other) {
            const open = await this.loanModel.countDocuments({ status: { $in: OPEN }, $or: [{ lender: me, borrower: other }, { lender: other, borrower: me }] });
            if (open >= MAX_OPEN_PER_PAIR) {
                const name = await this.nameOf(other);
                throw new Error(`You and ${name} already have ${MAX_OPEN_PER_PAIR} loans open. Finish or delete one first.`);
            }
        } else {
            const open = await this.loanModel.countDocuments({ owner: me, otherName: { $ne: null }, status: { $in: OPEN } });
            if (open >= MAX_OPEN_OUTSIDE) throw new Error(`You have ${MAX_OPEN_OUTSIDE} loans open with people outside the app. Finish or delete one first.`);
        }

        let doc;
        try {
            doc = await this.loanModel.create({
                owner: me,
                lender: lent ? me : other,
                borrower: lent ? other : me,
                otherName,
                amountCents,
                note: body.notes?.trim() || null,
                dueDate: body.dueDate ?? null,
                status: LOAN_STATUS.active,
                ...(body.clientId ? { clientId: body.clientId } : {}),
            });
        } catch (err: any) {
            // The same add arrived twice at the same moment: the other one made it
            if (err?.code === 11000 && body.clientId) {
                const first = await this.loanModel.findOne({ owner: me, clientId: body.clientId }).select('_id').lean();
                if (first) return this.one(first._id, me);
            }
            throw err;
        }
        this.countSend(user);
        if (other) this.notify.loanAdded(user, other, amountCents, lent, body.notes?.trim() || null);
        return this.one(doc._id, me);
    }

    /** The person who added it changes the total, note, date (or the outside person's name) */
    async edit(id: string, body: EditLoanDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.owned(id, user);
        if (loan.status === LOAN_STATUS.forgiven) throw new Error('The rest of this loan was let go, so it can only be deleted.');
        this.checkSends(user);
        const set: Record<string, unknown> = {};
        let amountCents = loan.amountCents;
        if (body.amount !== undefined && body.amount !== null) {
            amountCents = toCents(body.amount);
            if (amountCents <= 0) throw new Error('Invalid request');
            const paid = loan.paidCents || 0;
            if (amountCents < paid) throw new Error(`${money(paid)} has already been paid back, so the total can't be less than that.`);
            set.amountCents = amountCents;
            Object.assign(set, this.closeIfPaid(amountCents, paid, loan.forgivenCents || 0));
        }
        if (body.notes !== undefined) set.note = body.notes?.trim() || null;
        if (body.dueDate !== undefined) {
            this.checkDueDate(body.dueDate);
            set.dueDate = body.dueDate;
            set.remindedAt = null;
        }
        if (body.name !== undefined) {
            if (!loan.otherName) throw new Error("The name of someone in the app can't be changed here.");
            set.otherName = this.cleanName(body.name);
        }
        if (!Object.keys(set).length) return this.one(loan._id, me);
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, owner: me, paidCents: loan.paidCents || 0, amountCents: loan.amountCents },
            { $set: set },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.countSend(user);
        const other = this.otherUser(loan, me);
        if (other) {
            this.notify.loanChanged(user, other, {
                beforeCents: loan.amountCents,
                afterCents: updated.amountCents,
                leftCents: this.left(updated),
                noteChanged: body.notes !== undefined && (body.notes?.trim() || null) !== (loan.note ?? null),
                dateChanged: body.dueDate !== undefined && body.dueDate !== (loan.dueDate ?? null),
                dueDate: updated.dueDate ?? null,
            });
        }
        return this.one(loan._id, me);
    }

    /** The person who added it deletes it (any time) */
    async remove(id: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.owned(id, user);
        const gone = await this.loanModel.findOneAndDelete({ _id: loan._id, owner: me });
        if (!gone) throw new Error('Loan not found');
        this.countSend(user);
        const other = this.otherUser(loan, me);
        if (other) this.notify.loanDeleted(user, other, loan.amountCents, same(loan.lender, me));
    }

    /** "Tell Cara it's wrong": the other person sends the one who added it a message. Nothing changes. */
    async wrong(id: string, body: WrongDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user);
        if (same(loan.owner, me)) throw new Error('You added this loan: change it instead.');
        this.checkSends(user);
        this.countSend(user);
        this.notify.loanWrong(user, oid(loan.owner), loan.amountCents, body.message?.trim() || null);
        return { sent: true };
    }

    /* ------------------------------ payments ------------------------------ */

    /** A payment, by either person: counts at once, never more than what's left (each save only goes through if
     *  neither the total nor what's been paid changed since it was read) */
    async addPayment(id: string, body: PaybackDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user);
        if (loan.status !== LOAN_STATUS.active) throw new Error(this.closedWhy(loan.status));
        if ((loan.paybacks ?? []).length >= MAX_PAYMENTS) throw new Error('This loan has a lot of payments. Change one instead of adding more.');
        const cents = toCents(body.amount);
        const left = this.left(loan);
        if (cents <= 0) throw new Error('Invalid request');
        if (cents > left) throw new Error(`That's more than the ${money(left)} left.`);
        const date = this.paymentDate(body.date);
        this.checkSends(user);
        const paid = (loan.paidCents || 0) + cents;
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, status: LOAN_STATUS.active, paidCents: loan.paidCents || 0, amountCents: loan.amountCents },
            {
                $push: { paybacks: { amountCents: cents, date, status: PAYBACK_STATUS.accepted, note: body.notes?.trim() || null, addedBy: me, respondedAt: new Date() } },
                $set: { paidCents: paid, ...this.closeIfPaid(loan.amountCents, paid, loan.forgivenCents || 0) },
            },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.countSend(user);
        const other = this.otherUser(loan, me);
        if (other) this.notify.loanPaymentAdded(user, other, cents, this.left(updated), loan.amountCents, same(loan.borrower, me));
        return this.one(loan._id, me);
    }

    /** The payment's own person, or whoever added the loan, can change or delete it */
    private payment(loan: LoanDoc, paybackId: string, me: Types.ObjectId) {
        const pb = (loan.paybacks ?? []).find((p) => String(p._id) === String(paybackId));
        if (!pb) throw new Error('Payment not found');
        if (!same(pb.addedBy, me) && !same(loan.owner, me)) throw new Error('Only the person who added this payment can change it.');
        if (loan.status === LOAN_STATUS.forgiven) throw new Error("The rest of this loan was let go, so its payments can't be changed.");
        return pb;
    }

    async editPayment(id: string, paybackId: string, body: EditPaybackDto, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user);
        const pb = this.payment(loan, paybackId, me);
        const set: Record<string, unknown> = {};
        let cents = pb.amountCents;
        if (body.amount !== undefined && body.amount !== null) {
            cents = toCents(body.amount);
            if (cents <= 0) throw new Error('Invalid request');
            const room = this.left(loan) + pb.amountCents;
            if (cents > room) throw new Error(`That's more than the ${money(room)} left.`);
            set['paybacks.$.amountCents'] = cents;
        }
        if (body.notes !== undefined) set['paybacks.$.note'] = body.notes?.trim() || null;
        if (body.date !== undefined) set['paybacks.$.date'] = this.paymentDate(body.date);
        if (!Object.keys(set).length) return this.one(loan._id, me);
        this.checkSends(user);
        const paid = (loan.paidCents || 0) - pb.amountCents + cents;
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, paidCents: loan.paidCents || 0, amountCents: loan.amountCents, 'paybacks._id': pb._id },
            { $set: { ...set, paidCents: paid, ...this.closeIfPaid(loan.amountCents, paid, loan.forgivenCents || 0) } },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.countSend(user);
        const other = this.otherUser(loan, me);
        if (other) this.notify.loanPaymentChanged(user, other, pb.amountCents, cents, this.left(updated), loan.amountCents, same(pb.addedBy, me));
        return this.one(loan._id, me);
    }

    async deletePayment(id: string, paybackId: string, user: IUser) {
        const me = oid(user._id);
        const loan = await this.mine(id, user);
        const pb = this.payment(loan, paybackId, me);
        const paid = Math.max(0, (loan.paidCents || 0) - pb.amountCents);
        const updated = await this.loanModel.findOneAndUpdate(
            { _id: loan._id, paidCents: loan.paidCents || 0, amountCents: loan.amountCents, 'paybacks._id': pb._id },
            { $pull: { paybacks: { _id: pb._id } }, $set: { paidCents: paid, ...this.closeIfPaid(loan.amountCents, paid, loan.forgivenCents || 0) } },
            { new: true },
        );
        if (!updated) throw new Error('This loan changed. Refresh and try again.');
        this.countSend(user);
        const other = this.otherUser(loan, me);
        if (other) this.notify.loanPaymentDeleted(user, other, pb.amountCents, this.left(updated), loan.amountCents, same(pb.addedBy, me));
        return this.one(loan._id, me);
    }

    /* ------------------------------ app versions from before ------------------------------ */

    /** "Forget the rest" (older app versions): the person who added it lowers the total to what's been paid */
    async forgive(id: string, user: IUser) {
        const loan = await this.owned(id, user);
        if (loan.status !== LOAN_STATUS.active) throw new Error(this.closedWhy(loan.status));
        // nothing paid yet: the loan just goes
        if (!(loan.paidCents || 0)) {
            await this.remove(id, user);
            return null;
        }
        return this.edit(id, { amount: dollars(loan.paidCents) } as EditLoanDto, user);
    }

    noLongerNeeded(): never {
        throw new Error('Loans count straight away now, so there is nothing to confirm. Update the app to the latest version.');
    }

    private closedWhy(status: string) {
        if (status === LOAN_STATUS.repaid) return 'This loan is already paid back.';
        if (status === LOAN_STATUS.forgiven) return 'The rest of this loan was let go.';
        return 'Invalid request';
    }
}
