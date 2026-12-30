// Push notifications through Expo's push service.
//
// Who hears about what:
//   - costs and bills: everyone on it (payer and the people sharing it), except whoever made the change
//   - edits: only changes that matter (name, amount, who paid, who shares, date / schedule); people taken off
//     hear that they were taken off, people put on hear that they were added
//   - a cost made by a bill: everyone on it, because no person did it
//   - house: the admin hears about a new join request; the person hears when they're approved
// Nothing here ever throws into the caller: a push that fails must not undo or fail a saved change.
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Expo, ExpoPushMessage } from 'expo-server-sdk';
import { Model, Types } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { House } from 'src/modules/house/house.model';

type Id = Types.ObjectId | string;
type Actor = { _id?: Id; name?: string };

/** What a cost or bill looks like to the notifier */
export type Shared = {
    _id?: Id;
    name: string;
    amountCents: number;
    paidBy: Id;
    sharedBy: Id[];
    date?: Date;
};
export type BillShared = Shared & {
    frequency?: string;
    startDate?: Date;
    endDate?: Date | null;
    nextRunAt?: Date;
    isActive?: boolean;
};

export type Push = { to: Id; title: string; body: string; data?: Record<string, unknown> };

const MAX_TOKENS_PER_USER = 5;

const str = (id: Id | undefined | null) => (id == null ? '' : String((id as any)?._id ?? id));

export function money(cents: number) {
    return `$${(cents / 100).toLocaleString('en-AU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

/** Same equal split the app shows */
function shareCents(item: Shared) {
    return item.sharedBy.length ? Math.round(item.amountCents / item.sharedBy.length) : 0;
}

function involved(item: Shared) {
    return new Set([str(item.paidBy), ...item.sharedBy.map(str)]);
}

const shares = (item: Shared, userId: string) => item.sharedBy.some((u) => str(u) === userId);
const paid = (item: Shared, userId: string) => str(item.paidBy) === userId;

function firstName(name?: string) {
    return String(name ?? '').trim().split(/\s+/)[0] || 'Someone';
}

/** "tomorrow", "today" or "Friday 5 Mar": how far away a day is */
function whenLabel(dueDay: string, today: string) {
    const days = Math.round((Date.parse(`${dueDay}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000);
    if (days <= 0) return 'today';
    if (days === 1) return 'tomorrow';
    return dayLabel(dueDay);
}

/** "Friday 5 Mar" */
function dayLabel(day: string) {
    return new Date(`${day}T12:00:00Z`).toLocaleDateString('en-AU', { weekday: 'long', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

/** "$40.00 · paid by you · your share $13.33" */
function amountLine(item: Shared, userId: string, sharePrefix = 'your share') {
    // just yours (a personal bill's cost): the amount says it all
    if (paid(item, userId) && item.sharedBy.length === 1 && shares(item, userId)) return money(item.amountCents);
    const parts = [money(item.amountCents)];
    if (paid(item, userId)) parts.push('paid by you');
    if (shares(item, userId)) parts.push(`${sharePrefix} ${money(shareCents(item))}`);
    return parts.join(' · ');
}

const PER: Record<string, string> = { weekly: 'a week', monthly: 'a month', yearly: 'a year' };
function billAmount(bill: BillShared) {
    return bill.frequency && PER[bill.frequency] ? `${money(bill.amountCents)} ${PER[bill.frequency]}` : money(bill.amountCents);
}

const sameSet = (a: Id[], b: Id[]) => a.map(str).sort().join() === b.map(str).sort().join();
const sameTime = (a?: Date | null, b?: Date | null) => (a ? new Date(a).getTime() : 0) === (b ? new Date(b).getTime() : 0);

@Injectable()
export class NotificationService {
    private readonly logger = new Logger(NotificationService.name);
    private readonly expo = new Expo({ accessToken: process.env.EXPO_ACCESS_TOKEN || undefined });

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(House.name) private readonly houseModel: Model<House>,
    ) { }

    /* ------------------------------ phones and the setting ------------------------------ */

    async saveToken(user: Actor, token: string, platform?: string) {
        if (!Expo.isExpoPushToken(token)) throw new BadRequestException("That isn't a valid push token");
        const me = new Types.ObjectId(str(user._id));
        // A phone gets one account's pushes: whoever signed in last
        await this.userModel.updateMany({ _id: { $ne: me }, 'pushTokens.token': token }, { $pull: { pushTokens: { token } } });
        await this.userModel.updateOne({ _id: me }, { $pull: { pushTokens: { token } } });
        await this.userModel.updateOne(
            { _id: me },
            { $push: { pushTokens: { $each: [{ token, platform: platform ?? null, updatedAt: new Date() }], $slice: -MAX_TOKENS_PER_USER } } },
        );
        return { saved: true };
    }

    async removeToken(user: Actor, token: string) {
        await this.userModel.updateOne({ _id: new Types.ObjectId(str(user._id)) }, { $pull: { pushTokens: { token } } });
        return { removed: true };
    }

    async setEnabled(user: Actor, enabled: boolean) {
        await this.userModel.updateOne({ _id: new Types.ObjectId(str(user._id)) }, { $set: { notificationsEnabled: enabled } });
        return { enabled };
    }

    /* ------------------------------ sending ------------------------------ */

    /** Fire and forget: never throws, never blocks the request that caused it */
    private fire(pushes: Push[]) {
        if (!pushes.length) return;
        void this.send(pushes).catch((err) => this.logger.error(`push failed: ${err?.message ?? err}`));
    }

    async send(pushes: Push[]) {
        const ids = [...new Set(pushes.map((p) => str(p.to)))].filter((id) => Types.ObjectId.isValid(id));
        if (!ids.length) return;
        const users = await this.userModel
            .find({ _id: { $in: ids.map((id) => new Types.ObjectId(id)) }, notificationsEnabled: { $ne: false } })
            .select('+pushTokens')
            .lean();
        const tokensOf = new Map(users.map((u: any) => [String(u._id), (u.pushTokens ?? []).map((t: any) => t.token as string)]));

        const messages: ExpoPushMessage[] = [];
        for (const p of pushes) {
            const id = str(p.to);
            const tokens = tokensOf.get(id);
            // logged for every push (tests read this); no tokens = notifications off or no phone signed in
            this.logger.log(`[push] user=${id} on=${tokens !== undefined} phones=${tokens?.length ?? 0} title=${JSON.stringify(p.title)} body=${JSON.stringify(p.body)}`);
            for (const to of tokens ?? []) {
                if (!Expo.isExpoPushToken(to)) continue;
                messages.push({ to, title: p.title, body: p.body, data: p.data ?? {}, sound: 'default', priority: 'high' });
            }
        }
        if (!messages.length) return;

        for (const chunk of this.expo.chunkPushNotifications(messages)) {
            const tickets = await this.expo.sendPushNotificationsAsync(chunk);
            // a phone that uninstalled the app or turned notifications off for good: forget its token
            const dead = tickets
                .map((t, i) => (t.status === 'error' && t.details?.error === 'DeviceNotRegistered' ? (chunk[i].to as string) : null))
                .filter(Boolean) as string[];
            if (dead.length) await this.userModel.updateMany({}, { $pull: { pushTokens: { token: { $in: dead } } } });
        }
    }

    private others(ids: Iterable<string>, actor: Actor | null) {
        const me = actor ? str(actor._id) : null;
        return [...new Set(ids)].filter((id) => id && id !== me);
    }

    /* ------------------------------ costs ------------------------------ */

    /** One push per person for everything added in one go (a receipt scan can add several) */
    costsAdded(actor: Actor, costs: Shared[]) {
        const who = firstName(actor.name);
        const everyone = this.others(costs.flatMap((c) => [...involved(c)]), actor);
        this.fire(
            everyone.map((to) => {
                const mine = costs.filter((c) => involved(c).has(to));
                if (mine.length === 1) {
                    const c = mine[0];
                    return { to, title: `${who} added ${c.name}`, body: amountLine(c, to), data: { type: 'cost', id: str(c._id) } };
                }
                const share = mine.filter((c) => shares(c, to)).reduce((s, c) => s + shareCents(c), 0);
                const paidTotal = mine.filter((c) => paid(c, to)).reduce((s, c) => s + c.amountCents, 0);
                const parts = [share ? `Your share ${money(share)}` : null, paidTotal ? `You paid ${money(paidTotal)}` : null].filter(Boolean);
                return { to, title: `${who} added ${mine.length} costs`, body: parts.join(' · '), data: { type: 'costs' } };
            }),
        );
    }

    costEdited(actor: Actor, before: Shared, after: Shared) {
        const changes: string[] = [];
        if (before.amountCents !== after.amountCents) changes.push(`${money(before.amountCents)} → ${money(after.amountCents)}`);
        if (before.name !== after.name) changes.push(`was "${before.name}"`);
        if (!sameTime(before.date, after.date)) changes.push('new date');
        const payerChanged = str(before.paidBy) !== str(after.paidBy);
        const splitChanged = !sameSet(before.sharedBy, after.sharedBy);
        if (!changes.length && !payerChanged && !splitChanged) return; // a note, tag or category: stays quiet

        const who = firstName(actor.name);
        const was = involved(before);
        const now = involved(after);
        this.fire(
            this.others([...was, ...now], actor).map((to) => {
                if (!now.has(to)) {
                    return { to, title: `${who} took you off ${before.name}`, body: `${money(before.amountCents)} · it no longer counts for you`, data: { type: 'costs' } };
                }
                if (!was.has(to)) {
                    return { to, title: `${who} added you to ${after.name}`, body: amountLine(after, to), data: { type: 'cost', id: str(after._id) } };
                }
                const mine = [...changes];
                if (payerChanged) mine.push(paid(after, to) ? 'now paid by you' : 'paid by someone else now');
                if (splitChanged) mine.push('split changed');
                if (shares(after, to)) mine.push(`your share ${money(shareCents(after))}`);
                return { to, title: `${who} edited ${after.name}`, body: mine.join(' · '), data: { type: 'cost', id: str(after._id) } };
            }),
        );
    }

    costDeleted(actor: Actor, cost: Shared) {
        const who = firstName(actor.name);
        this.fire(
            this.others(involved(cost), actor).map((to) => ({
                to,
                title: `${who} deleted ${cost.name}`,
                body: amountLine(cost, to, 'your share was'),
                data: { type: 'costs' },
            })),
        );
    }

    /* ------------------------------ bills ------------------------------ */

    billAdded(actor: Actor, bill: BillShared) {
        const who = firstName(actor.name);
        this.fire(
            this.others(involved(bill), actor).map((to) => ({
                to,
                title: `${who} added the bill ${bill.name}`,
                body: [billAmount(bill), paid(bill, to) ? 'paid by you' : null, shares(bill, to) ? `your share ${money(shareCents(bill))}` : null]
                    .filter(Boolean)
                    .join(' · '),
                data: { type: 'bill', id: str(bill._id) },
            })),
        );
    }

    billEdited(actor: Actor, before: BillShared, after: BillShared) {
        const changes: string[] = [];
        if (before.amountCents !== after.amountCents || before.frequency !== after.frequency) changes.push(`${billAmount(before)} → ${billAmount(after)}`);
        if (before.name !== after.name) changes.push(`was "${before.name}"`);
        if (!sameTime(before.startDate, after.startDate) || !sameTime(before.nextRunAt, after.nextRunAt)) changes.push('new date');
        if (!sameTime(before.endDate, after.endDate)) changes.push(after.endDate ? 'new end date' : 'no end date now');
        if (before.isActive !== after.isActive && after.isActive !== undefined) changes.push(after.isActive ? 'resumed' : 'paused');
        const payerChanged = str(before.paidBy) !== str(after.paidBy);
        const splitChanged = !sameSet(before.sharedBy, after.sharedBy);
        if (!changes.length && !payerChanged && !splitChanged) return;

        const who = firstName(actor.name);
        const was = involved(before);
        const now = involved(after);
        this.fire(
            this.others([...was, ...now], actor).map((to) => {
                if (!now.has(to)) {
                    return { to, title: `${who} took you off the bill ${before.name}`, body: `${billAmount(before)} · future charges won't include you`, data: { type: 'bills' } };
                }
                if (!was.has(to)) {
                    return {
                        to,
                        title: `${who} added you to the bill ${after.name}`,
                        body: [billAmount(after), shares(after, to) ? `your share ${money(shareCents(after))}` : null].filter(Boolean).join(' · '),
                        data: { type: 'bill', id: str(after._id) },
                    };
                }
                const mine = [...changes];
                if (payerChanged) mine.push(paid(after, to) ? 'now paid by you' : 'paid by someone else now');
                if (splitChanged) mine.push('split changed');
                if (shares(after, to)) mine.push(`your share ${money(shareCents(after))}`);
                return { to, title: `${who} edited the bill ${after.name}`, body: mine.join(' · '), data: { type: 'bill', id: str(after._id) } };
            }),
        );
    }

    billDeleted(actor: Actor, bill: BillShared) {
        const who = firstName(actor.name);
        this.fire(
            this.others(involved(bill), actor).map((to) => ({
                to,
                title: `${who} deleted the bill ${bill.name}`,
                body: `${billAmount(bill)} · no more charges from it`,
                data: { type: 'bills' },
            })),
        );
    }

    /** The bill job made today's cost: everyone on it hears, nobody did it */
    billCostCreated(cost: Shared) {
        this.fire(
            this.others(involved(cost), null).map((to) => ({
                to,
                title: `${cost.name} was added to costs`,
                body: `From your bill · ${amountLine(cost, to)}`,
                data: { type: 'cost', id: str(cost._id) },
            })),
        );
    }

    /* ------------------------------ income ------------------------------ */

    /** Payday: ask the person whether their pay came in */
    paydayDue(userId: Id, income: { _id?: Id; name: string; amountCents: number }) {
        this.fire([
            {
                to: str(userId),
                title: `Did your ${income.name} pay arrive?`,
                body: `${money(income.amountCents)} was due today. Tap to confirm it.`,
                data: { type: 'income-confirm', id: str(income._id) },
            },
        ]);
    }

    /* ------------------------------ house ------------------------------ */

    joinRequestReceived(houseId: Id, requester: Actor) {
        void (async () => {
            const house = await this.houseModel.findById(houseId).select({ admin: 1, name: 1 }).lean();
            if (!house?.admin) return;
            this.fire([
                {
                    to: str(house.admin as any),
                    title: `New request to join ${house.name}`,
                    body: `${requester.name || 'Someone'} wants to join. Open Profile to approve or decline.`,
                    data: { type: 'house-requests' },
                },
            ]);
        })().catch((err) => this.logger.error(`push failed: ${err?.message ?? err}`));
    }

    /* --------------------------- settling up --------------------------- */
    // Paying back is a request the other person accepts or rejects, and both sides
    // hear about every step, so nobody can quietly record or change a payment.

    /** The person owed recorded money they got from `payer`: it already counts */
    settlementRecorded(receiver: Actor, payer: Id, cents: number) {
        this.fire([{ to: payer, title: `${firstName(receiver.name)} recorded ${money(cents)} you paid them`, body: `It's taken off what you owe ${firstName(receiver.name)}.`, data: { type: 'settlement' } }]);
    }

    settlementRequested(payer: Actor, to: Id, cents: number) {
        this.fire([{ to, title: `${firstName(payer.name)} says they paid you ${money(cents)}`, body: 'Accept it if you got the money. Your balance only changes once you do.', data: { type: 'settlement' } }]);
    }

    settlementResent(payer: Actor, to: Id, beforeCents: number, afterCents: number, wasRejected: boolean) {
        const what = beforeCents === afterCents ? money(afterCents) : `${money(afterCents)} (was ${money(beforeCents)})`;
        this.fire([{ to, title: `${firstName(payer.name)} ${wasRejected ? 'sent the payment again' : 'changed the payment'}: ${what}`, body: 'Accept it if you got the money.', data: { type: 'settlement' } }]);
    }

    settlementCancelled(payer: Actor, to: Id, cents: number) {
        this.fire([{ to, title: `${firstName(payer.name)} cancelled a ${money(cents)} payment`, body: 'Nothing changed in your balance.', data: { type: 'settlement' } }]);
    }

    settlementAccepted(receiver: Actor, payer: Id, cents: number) {
        this.fire([{ to: payer, title: `${firstName(receiver.name)} confirmed your ${money(cents)} payment`, body: 'Your balance is updated.', data: { type: 'settlement' } }]);
    }

    settlementRejected(receiver: Actor, payer: Id, cents: number) {
        this.fire([{ to: payer, title: `${firstName(receiver.name)} didn't confirm your ${money(cents)} payment`, body: 'You can change it and send it again, or cancel it.', data: { type: 'settlement' } }]);
    }

    settlementDeleted(payer: Actor, to: Id, cents: number) {
        this.fire([{ to, title: `${firstName(payer.name)} removed a ${money(cents)} payment`, body: 'They owe you that amount again.', data: { type: 'settlement' } }]);
    }

    /* ------------------------------ loans ------------------------------ */
    // Only the two people on a loan hear about it (a loan with someone outside the app tells no one).
    // A loan never changes the house balance. Every change tells the other person what changed.

    loanAdded(by: Actor, to: Id, cents: number, theyLent: boolean, note: string | null) {
        const who = firstName(by.name);
        const why = note ? ` for ${note}` : '';
        this.fire([{
            to,
            title: theyLent ? `${who} lent you ${money(cents)}${why}` : `${who} borrowed ${money(cents)} from you${why}`,
            body: `It's under Loans on your Dashboard. If it's not right, open it and tell ${who}.`,
            data: { type: 'loan' },
        }]);
    }

    loanChanged(by: Actor, to: Id, c: { beforeCents: number; afterCents: number; leftCents: number; noteChanged: boolean; dateChanged: boolean; dueDate: string | null }) {
        const who = firstName(by.name);
        const parts: string[] = [];
        if (c.beforeCents !== c.afterCents) parts.push(`total ${money(c.afterCents)} (was ${money(c.beforeCents)})`);
        if (c.dateChanged) parts.push(c.dueDate ? `pay back by ${dayLabel(c.dueDate)}` : 'no pay-back date');
        if (c.noteChanged) parts.push('the note');
        const what = parts.length ? parts.join(', ') : 'the loan';
        this.fire([{
            to,
            title: `${who} changed a loan: ${what}`,
            body: c.leftCents > 0 ? `${money(c.leftCents)} still to pay back.` : 'It is now paid back.',
            data: { type: 'loan' },
        }]);
    }

    loanDeleted(by: Actor, to: Id, cents: number, theyLent: boolean) {
        const who = firstName(by.name);
        this.fire([{ to, title: `${who} deleted a ${money(cents)} loan`, body: theyLent ? 'You owe them nothing for it.' : "They're not paying it back through the app any more.", data: { type: 'loan' } }]);
    }

    loanWrong(by: Actor, to: Id, cents: number, message: string | null) {
        const who = firstName(by.name);
        this.fire([{ to, title: `${who} says the ${money(cents)} loan isn't right`, body: message ? `"${message}"` : 'Open it to check, and change it if needed.', data: { type: 'loan' } }]);
    }

    loanPaymentAdded(by: Actor, to: Id, cents: number, leftCents: number, totalCents: number, theyPaid: boolean) {
        const who = firstName(by.name);
        this.fire([{
            to,
            title: theyPaid ? `${who} paid you back ${money(cents)}` : `${who} says you paid back ${money(cents)}`,
            body: leftCents > 0 ? `${money(leftCents)} of ${money(totalCents)} still to pay back.` : 'The loan is paid back.',
            data: { type: 'loan' },
        }]);
    }

    loanPaymentChanged(by: Actor, to: Id, beforeCents: number, afterCents: number, leftCents: number, totalCents: number, theirOwn: boolean) {
        const who = firstName(by.name);
        const whose = theirOwn ? 'their' : 'your';
        const what = beforeCents === afterCents ? `${whose} ${money(afterCents)} payment` : `${whose} payment to ${money(afterCents)} (was ${money(beforeCents)})`;
        this.fire([{
            to,
            title: `${who} changed ${what}`,
            body: leftCents > 0 ? `${money(leftCents)} of ${money(totalCents)} still to pay back.` : 'The loan is paid back.',
            data: { type: 'loan' },
        }]);
    }

    loanPaymentDeleted(by: Actor, to: Id, cents: number, leftCents: number, totalCents: number, theirOwn: boolean) {
        const who = firstName(by.name);
        this.fire([{
            to,
            title: `${who} deleted ${theirOwn ? 'their' : 'your'} ${money(cents)} payment`,
            body: `${money(leftCents)} of ${money(totalCents)} still to pay back.`,
            data: { type: 'loan' },
        }]);
    }

    /** "Pay Ava back by tomorrow": the borrower, from 2 days before the pay-back-by date */
    loanReminder(borrower: Id, lenderName: string, cents: number, dueDay: string, today: string) {
        const when = whenLabel(dueDay, today);
        const who = firstName(lenderName) || 'them';
        this.fire([{ to: borrower, title: `Pay ${who} back by ${when}`, body: `${money(cents)} is left on the loan from ${who}.`, data: { type: 'loan' } }]);
    }

    /** "Mum should pay you back by tomorrow": the lender, when the borrower isn't in the app */
    loanDueBack(lender: Id, borrowerName: string, cents: number, dueDay: string, today: string) {
        const when = whenLabel(dueDay, today);
        const who = firstName(borrowerName) || 'They';
        this.fire([{ to: lender, title: `${who} should pay you back by ${when}`, body: `${money(cents)} is left on the loan.`, data: { type: 'loan' } }]);
    }

    /** Someone left a house (or was removed): to each housemate whose money with them became a loan, or whose
     *  loans with them split into a copy each. `owedCents`/`theyOwe` are from that housemate's side. */
    houseExitLoans(news: { userId: string; owedCents: number; theyOwe: boolean; split: number }[], leaver: Actor, houseName: string, removed: boolean) {
        const who = firstName(leaver.name);
        this.fire(
            news.map((n) => {
                const parts: string[] = [];
                // theyOwe: the housemate owes the person who left
                if (n.owedCents > 0) parts.push(n.theyOwe ? `The ${money(n.owedCents)} you owe ${who} is now a loan.` : `The ${money(n.owedCents)} ${who} owes you is now a loan.`);
                if (n.split > 0) parts.push(`${n.split === 1 ? 'Your loan' : 'Your loans'} with ${who} ${n.split === 1 ? 'is' : 'are'} now only yours to update.`);
                parts.push('Find it under Loans.');
                return { to: n.userId, title: removed ? `${who} was removed from ${houseName}` : `${who} left ${houseName}`, body: parts.join(' '), data: { type: 'loan' } };
            }),
        );
    }

    /** To the person the admin removed, when their money or loans with housemates became their own loans */
    removedWithLoans(to: Id, houseName: string, news: { name: string; owedCents: number; theyOwe: boolean; split: number }[]) {
        const owed = news.filter((n) => n.owedCents > 0).map((n) => (n.theyOwe ? `${firstName(n.name)} owes you ${money(n.owedCents)}` : `you owe ${firstName(n.name)} ${money(n.owedCents)}`));
        const split = news.some((n) => n.split > 0);
        const parts: string[] = [];
        if (owed.length) parts.push(`What's still owed is now under Loans: ${owed.join(', ')}.`);
        if (split) parts.push(`Your loans with housemates are now only yours to update.`);
        if (!parts.length) return;
        this.fire([{ to, title: `You were removed from ${houseName}`, body: parts.join(' '), data: { type: 'loan' } }]);
    }

    joinApproved(userId: Id, houseName: string, admin: Actor) {
        this.fire([{ to: userId, title: `You're in ${houseName}`, body: `${firstName(admin.name)} approved your request.`, data: { type: 'house' } }]);
    }
}
