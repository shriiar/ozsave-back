// src/modules/house/services/house-exit.helper.ts
//
// Shared rules for someone leaving a house, whether the admin removes them or they leave themselves.
// Once someone is out they can't settle up (settling needs both people in the house) and bills can't
// charge them, so money and bills are sorted out first. Loans too: an open loan either way blocks leaving
// until it's paid back or the lender lets the rest go; loans never confirmed are just cancelled.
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

    // Open loans either way (only the two people on a loan are named: the admin just sees that there are some)
    const loans = await balanceModel.db
        .collection('loans')
        .find({ house, status: 'active', $or: [{ lender: member }, { borrower: member }] }, { projection: { lender: 1, borrower: 1, amountCents: 1, paidCents: 1, forgivenCents: 1 }, session })
        .toArray();
    const loanPeopleIds = loans.map((l) => (member.equals(l.lender) ? l.borrower : l.lender));
    const loanPeople = loanPeopleIds.length
        ? await balanceModel.db.collection('users').find({ _id: { $in: loanPeopleIds } }, { projection: { name: 1 }, session }).toArray()
        : [];
    const openLoans = loans.map((l) => {
        const lending = member.equals(l.lender);
        const other = lending ? l.borrower : l.lender;
        const name = String(loanPeople.find((p) => p._id.equals(other))?.name ?? 'Someone').split(' ')[0];
        const cents = Math.max(0, (l.amountCents || 0) - (l.paidCents || 0) - (l.forgivenCents || 0));
        return { name, cents, lending };
    });

    return { owing, onlyThemBills: onlyThem.map(b => String(b.name)), openLoans };
}

export type ExitStep = { key: 'settle' | 'bills' | 'admin'; done: boolean; title: string; items: string[] };

/**
 * The "before they can leave" checklist for one member, worded for them (name null: "you") or for the
 * admin removing them ("Ben"). Also lists the bills that will go with them, for the final confirmation.
 */
export async function exitChecklist({ balanceModel, billingModel, houseId, memberId, name }: {
    balanceModel: Model<Balance>;
    billingModel: Model<Billing>;
    houseId: Types.ObjectId | string;
    memberId: Types.ObjectId | string;
    name: string | null;
}) {
    const you = name === null;
    const who = you ? 'you' : name;
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const { owing, onlyThemBills, openLoans } = await exitBlockers({ balanceModel, billingModel, houseId: house, memberId: member });
    const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    // Loans sit with settling up, so app versions from before loans still show them
    const loanItems = you
        ? openLoans.map((l) =>
            l.lending
                ? `${l.name} still owes you ${money(l.cents)} on a loan: they pay it back, or you choose Forget the rest`
                : `You still owe ${l.name} ${money(l.cents)} on a loan`,
        )
        : openLoans.length
            ? [`${name} has ${openLoans.length === 1 ? 'a loan' : `${openLoans.length} loans`} with someone to sort out first`]
            : [];
    const settleTitle = owing.length
        ? (you ? 'Settle up with everyone' : `${name} settles up with everyone`)
        : openLoans.length
            ? (you ? 'Sort out your loans' : `${name} sorts out their loans`)
            : 'Settled up';

    const steps: ExitStep[] = [
        {
            key: 'settle',
            done: owing.length === 0 && openLoans.length === 0,
            title: settleTitle,
            items: [
                ...owing.map((o) => {
                    if (you) return o.youOwe ? `You owe ${o.name} ${money(o.cents)}` : `${o.name} owes you ${money(o.cents)}: they settle up with you, then you accept it`;
                    return o.youOwe ? `${name} owes ${o.name} ${money(o.cents)}` : `${o.name} owes ${name} ${money(o.cents)}`;
                }),
                ...loanItems,
            ],
        },
        {
            key: 'bills',
            done: onlyThemBills.length === 0,
            title: onlyThemBills.length ? 'Change who these bills are split with' : `No bills split only with ${who}`,
            items: onlyThemBills.map((b) => `${b} is split only with ${who}`),
        },
    ];

    // Bills they pay that anyone else is on (even a bill only for someone else): these go with them,
    // and the others come off them
    const theirShared = await billingModel
        .find({ house, paidBy: member, sharedBy: { $elemMatch: { $ne: member } } })
        .select({ name: 1, sharedBy: 1 })
        .lean();
    const otherIds = [...new Set(theirShared.flatMap((b) => (b.sharedBy ?? []).map(String)))].filter((id) => !member.equals(id));
    const people = otherIds.length
        ? await billingModel.db.collection('users').find({ _id: { $in: otherIds.map((id) => new mongoose.Types.ObjectId(id)) } }, { projection: { name: 1 } }).toArray()
        : [];
    const first = (id: any) => String(people.find((p) => String(p._id) === String(id))?.name ?? 'Someone').split(' ')[0];
    const billsGoing = theirShared.map((b) => {
        const others = (b.sharedBy ?? []).filter((id: any) => !member.equals(id)).map(first);
        const list = others.length <= 1 ? others.join('') : `${others.slice(0, -1).join(', ')} and ${others[others.length - 1]}`;
        return `${b.name} goes with ${who} as ${you ? 'your' : 'their'} own bill; ${list} ${others.length === 1 ? 'comes' : 'come'} off it`;
    });

    return { steps, billsGoing };
}

/**
 * Checks someone can leave and tidies their bills. In order:
 *  1. Money owing either way blocks it (they can't settle up once they're out).
 *  2. A bill someone else pays that's split with only them blocks it (it would be split with no one).
 * Then every bill they pay goes with them as their own (no house, split with only them; others come off it),
 * and they're taken off the split of every bill others pay (paused and ended ones too); a bill left with only
 * its payer becomes that payer's own. Past costs keep them by name; their balance is zero, so nothing is owed.
 */
export async function prepareMemberExit({ balanceModel, billingModel, houseId, memberId, name, session }: ExitArgs) {
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const you = name === null;
    const who = you ? 'You' : name || 'This member';
    const problems: string[] = [];

    const { owing, onlyThemBills, openLoans } = await exitBlockers({ balanceModel, billingModel, houseId: house, memberId: member, session });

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

    // 2b) An open loan either way (paid back, or the lender lets the rest go, first)
    if (openLoans.length) {
        problems.push(
            you
                ? `You still have ${openLoans.length === 1 ? 'a loan' : `${openLoans.length} loans`} to sort out. ${openLoans.length === 1 ? "It's" : "They're"} paid back, or the person who lent the money chooses Forget the rest.`
                : `${who} still has ${openLoans.length === 1 ? 'a loan' : `${openLoans.length} loans`} with someone to sort out first.`,
        );
    }

    if (problems.length) throw new Error(problems.join(' '));

    // Loans never confirmed (waiting, or turned down) counted for nothing: they go
    await balanceModel.db
        .collection('loans')
        .deleteMany({ house, status: { $in: ['waiting', 'declined'] }, $or: [{ lender: member }, { borrower: member }] }, { session });

    // 3) Bills they pay go with them: the money comes from them, so each becomes their own bill (no
    //    house, split with only them) and everyone else is taken off it. Nobody else ends up paying a bill
    //    they never paid. Past costs from those bills stay with the house.
    await billingModel.updateMany({ house, paidBy: member }, { $set: { house: null, sharedBy: [member] } }, { session });

    // Off the split of every bill others pay, so later costs aren't shared with someone who left. Paused and
    // ended bills too: either can be resumed or extended later, and would then charge them.
    await billingModel.updateMany({ house, sharedBy: member }, { $pull: { sharedBy: member } }, { session });
    // A paused or ended bill split only with them now has nobody on it: it's left to the person who pays it
    // (a running one like that blocks leaving, above)
    await billingModel.updateMany(
        { house, sharedBy: { $size: 0 } },
        [{ $set: { sharedBy: ['$paidBy'], house: null } }],
        { session },
    );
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
