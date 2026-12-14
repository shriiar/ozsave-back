// src/modules/house/services/house-exit.helper.ts
//
// Shared rules for someone leaving a house, whether the admin removes them or they leave themselves.
// Once someone is out they can't settle up (settling needs both people in the house) and bills can't
// charge them, so money and bills are sorted out first.
import { ConflictException } from '@nestjs/common';
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';

type ExitArgs = {
    balanceModel: Model<Balance>;
    billingModel: Model<Billing>;
    houseId: Types.ObjectId | string;
    memberId: Types.ObjectId | string;
    /** "Ben" when the admin removes them; null when it's the person leaving ("You ...") */
    name: string | null;
    session: ClientSession;
    /** They've seen and accepted that their bills shared with others will be deleted */
    confirmBills?: boolean;
};

/** Bills that are still going to charge someone. */
export function runningBillsFilter(houseId: Types.ObjectId) {
    return { house: houseId, isActive: true, $or: [{ endDate: null }, { endDate: { $gte: new Date() } }] };
}

/**
 * What stops someone leaving, all at once: money owed either way (one line per person) and running
 * bills someone else pays that are split with only them. Used by the leave rules and by the
 * "before you can leave" checklist, so both always agree.
 */
export async function exitBlockers({ balanceModel, billingModel, houseId, memberId, session }: {
    balanceModel: Model<Balance>;
    billingModel: Model<Billing>;
    houseId: Types.ObjectId | string;
    memberId: Types.ObjectId | string;
    session?: ClientSession;
}) {
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));

    const open = await balanceModel
        .find({ house, amountCents: { $gt: 0 }, $or: [{ from: member }, { to: member }] })
        .select({ from: 1, to: 1, amountCents: 1 })
        .session(session ?? null)
        .lean();
    const otherIds = open.map(b => (member.equals(b.from) ? b.to : b.from));
    const people = otherIds.length
        ? await balanceModel.db.collection('users').find({ _id: { $in: otherIds } }, { projection: { name: 1 }, session }).toArray()
        : [];
    const nameOf = (id: Types.ObjectId) => String(people.find(p => p._id.equals(id))?.name ?? 'Someone');
    // `from` owes `to`
    const owing = open.map(b => {
        const youOwe = member.equals(b.from);
        const other = youOwe ? b.to : b.from;
        return { userId: String(other), name: nameOf(other), cents: b.amountCents || 0, youOwe };
    });

    const onlyThem = await billingModel
        .find({ ...runningBillsFilter(house), paidBy: { $ne: member }, sharedBy: [member] })
        .select({ name: 1 })
        .session(session ?? null)
        .lean();

    return { owing, onlyThemBills: onlyThem.map(b => String(b.name)) };
}

/**
 * Checks someone can leave and tidies their bills. In order:
 *  1. Money owing either way blocks it (they can't settle up once they're out).
 *  2. A bill someone else pays that's split with only them blocks it (it would be split with no one).
 *  3. Bills they pay that others share: without `confirmBills` this throws 409 saying who each bill moves
 *     to (the first other person sharing it), so the app can ask and retry. Bills just for themselves
 *     aren't mentioned: they're nobody else's business.
 * Then each shared bill gets its new payer, bills just for them go with them (personal, no house), and they're
 * taken off the split of running bills others pay; a bill left with only its payer becomes that payer's own. Past costs keep them by name; their balance is zero, so nothing is owed.
 */
export async function prepareMemberExit({ balanceModel, billingModel, houseId, memberId, name, session, confirmBills }: ExitArgs) {
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const you = name === null;
    const who = you ? 'You' : name || 'This member';
    const problems: string[] = [];

    const { owing, onlyThemBills } = await exitBlockers({ balanceModel, billingModel, houseId: house, memberId: member, session });

    // 1) Money owing either way
    if (owing.length) {
        const cents = owing.reduce((sum, o) => sum + o.cents, 0);
        problems.push(`${who} still ${you ? 'have' : 'has'} $${(cents / 100).toFixed(2)} to settle up in this house.`);
    }

    // 2) A running bill someone else pays, split with only them
    if (onlyThemBills.length) {
        const list = onlyThemBills.join(', ');
        problems.push(
            `${onlyThemBills.length === 1 ? 'The bill' : 'The bills'} ${list} ${onlyThemBills.length === 1 ? 'is' : 'are'} only split with ${you ? 'you' : who}. Change who ${onlyThemBills.length === 1 ? "it's" : "they're"} split with first.`,
        );
    }

    if (problems.length) throw new Error(problems.join(' '));

    // 3) Bills they pay that others share in: each one passes to the first other person sharing it
    //    (in the bill's own order), who pays it from now on. Ask first, naming who gets which bill.
    const theirBills = await billingModel.find({ house, paidBy: member }).select({ name: 1, sharedBy: 1 }).session(session).lean();
    const handovers = theirBills
        .map(b => ({ bill: b, to: (b.sharedBy ?? []).find((id: any) => !member.equals(id)) as Types.ObjectId | undefined }))
        .filter(h => !!h.to);
    const ownOnly = theirBills.filter(b => !handovers.some(h => h.bill._id.equals(b._id)));

    if (handovers.length && !confirmBills) {
        const people = await billingModel.db
            .collection('users')
            .find({ _id: { $in: handovers.map(h => h.to!) } }, { projection: { name: 1 }, session })
            .toArray();
        const firstName = (id: Types.ObjectId) => String(people.find(p => p._id.equals(id))?.name ?? 'someone').split(' ')[0];
        const list = handovers.map(h => `${h.bill.name} → ${firstName(h.to!)}`).join(', ');
        const one = handovers.length === 1;
        throw new ConflictException(
            `${who} ${you ? 'pay' : 'pays'} for ${one ? 'a bill' : 'bills'} shared with others. ` +
            `${one ? 'It moves' : 'They move'} to the next person sharing ${one ? 'it' : 'each one'}, who pays from now on: ${list}. Past costs stay.`,
        );
    }

    // Hand each shared bill over and take the leaver off it
    for (const h of handovers) {
        await billingModel.updateOne({ _id: h.bill._id }, { $set: { paidBy: h.to }, $pull: { sharedBy: member } }, { session });
    }
    // Bills just for themselves are personal: they go with them (normally they already have no house)
    if (ownOnly.length) {
        await billingModel.updateMany({ _id: { $in: ownOnly.map(b => b._id) } }, { $set: { house: null } }, { session });
    }
    // Off the split of running bills others pay, so later costs aren't shared with someone who left
    const running = runningBillsFilter(house);
    await billingModel.updateMany({ ...running, sharedBy: member }, { $pull: { sharedBy: member } }, { session });
    // A bill now only for the person who pays it is personal, like any other bill only one person is on
    await billingModel.updateMany(
        { house, sharedBy: { $size: 1 }, $expr: { $eq: [{ $arrayElemAt: ['$sharedBy', 0] }, '$paidBy'] } },
        { $set: { house: null } },
        { session },
    );
    // Payment requests to or from them can't be accepted any more: take them away
    await balanceModel.db.collection('settlements').deleteMany(
        { house, open: true, $or: [{ fromUser: member }, { toUser: member }] },
        { session },
    );
}

/** People on a cost or payment who are no longer in the house, with names, for "X has left" messages. */
export async function formerMembers(
    connection: mongoose.Connection,
    houseMembers: Types.ObjectId[],
    people: (Types.ObjectId | string)[],
    session: ClientSession,
): Promise<string[]> {
    const inHouse = new Set(houseMembers.map(String));
    const gone = [...new Set(people.map(String))].filter(id => !inHouse.has(id));
    if (!gone.length) return [];
    const users = await connection
        .collection('users')
        .find({ _id: { $in: gone.map(id => new mongoose.Types.ObjectId(id)) } }, { projection: { name: 1 }, session })
        .toArray();
    return gone.map(id => users.find(u => String(u._id) === id)?.name || 'Someone');
}

export function joinNames(names: string[]) {
    return names.length <= 1 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}
