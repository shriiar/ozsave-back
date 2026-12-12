// src/modules/house/services/house-exit.helper.ts
//
// Shared rules for someone leaving a house, whether the admin removes them or they leave themselves.
// Once someone is out they can't settle up (settling needs both people in the house) and bills can't
// charge them, so money and bills are sorted out first.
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
};

/** Bills that are still going to charge someone. */
export function runningBillsFilter(houseId: Types.ObjectId) {
    return { house: houseId, isActive: true, $or: [{ endDate: null }, { endDate: { $gte: new Date() } }] };
}

/**
 * Throws a plain-English reason if this person can't leave yet; otherwise takes them off every running
 * bill's split. Past costs keep them (with their names), which is fine because their balance is zero.
 */
export async function prepareMemberExit({ balanceModel, billingModel, houseId, memberId, name, session }: ExitArgs) {
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const you = name === null;
    const who = you ? 'You' : name || 'This member';
    const problems: string[] = [];

    // 1) Money owing either way
    const open = await balanceModel
        .find({ house, amountCents: { $gt: 0 }, $or: [{ from: member }, { to: member }] })
        .select({ amountCents: 1 })
        .session(session)
        .lean();
    if (open.length) {
        const cents = open.reduce((sum, b) => sum + (b.amountCents || 0), 0);
        problems.push(`${who} still ${you ? 'have' : 'has'} $${(cents / 100).toFixed(2)} to settle up in this house.`);
    }

    // 2) Running bills that would have nobody to charge
    const running = runningBillsFilter(house);
    const paying = await billingModel.find({ ...running, paidBy: member }).select({ name: 1 }).session(session).lean();
    if (paying.length) {
        const list = paying.map(b => b.name).join(', ');
        problems.push(`${who} ${you ? 'pay' : 'pays'} for ${paying.length === 1 ? 'the bill' : 'the bills'} ${list}. Change who pays first.`);
    }
    const onlyThem = await billingModel
        .find({ ...running, paidBy: { $ne: member }, sharedBy: [member] })
        .select({ name: 1 })
        .session(session)
        .lean();
    if (onlyThem.length) {
        const list = onlyThem.map(b => b.name).join(', ');
        problems.push(
            `${onlyThem.length === 1 ? 'The bill' : 'The bills'} ${list} ${onlyThem.length === 1 ? 'is' : 'are'} only split with ${you ? 'you' : who}. Change who ${onlyThem.length === 1 ? "it's" : "they're"} split with first.`,
        );
    }

    if (problems.length) throw new Error(problems.join(' '));

    // Off every running bill's split, so future costs aren't shared with someone who left
    await billingModel.updateMany({ ...running, sharedBy: member }, { $pull: { sharedBy: member } }, { session });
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
