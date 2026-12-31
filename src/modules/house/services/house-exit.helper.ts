// src/modules/house/services/house-exit.helper.ts
//
// Shared rules for someone leaving a house, whether the admin removes them or they leave themselves.
// Leaving means being on your own: nothing ties you to the people in the house any more. Bills can't charge
// someone who left, so those are sorted out first. Money still owed either way doesn't stop anyone leaving:
// it becomes loans, one private copy each, and loans with housemates split into a copy each too
// (see loan-split.helper).
import mongoose, { ClientSession, Model, Types } from 'mongoose';
import { Balance } from 'src/modules/balance/balance.model';
import { Billing } from 'src/modules/billing/billing.model';
import { leftoverLoan, splitSharedLoan } from 'src/modules/loan/loan-split.helper';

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

    return { owing, onlyThemBills: onlyThem.map(b => String(b.name)) };
}

export type ExitStep = { key: 'settle' | 'bills' | 'admin'; done: boolean; title: string; items: string[] };

/** Loans both people are on (not someone outside the app), with this member on one side */
function sharedLoansFilter(member: Types.ObjectId) {
    return { lender: { $ne: null }, borrower: { $ne: null }, $or: [{ lender: member }, { borrower: member }] };
}

/**
 * The "before they can leave" checklist for one member, worded for them (name null: "you") or for the
 * admin removing them ("Ben"). Also lists, for the final confirmation, the bills that will go with them,
 * what's owed that becomes loans ("You owe Ben $100") and whose loans split into a copy each.
 */
export async function exitChecklist({ balanceModel, billingModel, houseId, memberId, name, viewerId }: {
    balanceModel: Model<Balance>;
    billingModel: Model<Billing>;
    houseId: Types.ObjectId | string;
    memberId: Types.ObjectId | string;
    name: string | null;
    /** The admin reading it (removing someone): their own lines say "you" */
    viewerId?: Types.ObjectId | string;
}) {
    const you = name === null;
    const who = you ? 'you' : name;
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const { owing, onlyThemBills } = await exitBlockers({ balanceModel, billingModel, houseId: house, memberId: member });
    const money = (cents: number) => `$${(cents / 100).toFixed(2)}`;
    const firstOf = (n: string) => n.trim().split(/\s+/)[0] || 'Someone';

    // Money owed doesn't stop anyone leaving any more: it becomes loans
    const toLoans = owing.map((o) => {
        const them = firstOf(o.name);
        if (you) return o.youOwe ? `You owe ${them} ${money(o.cents)}` : `${them} owes you ${money(o.cents)}`;
        if (viewerId && String(viewerId) === o.userId) return o.youOwe ? `${name} owes you ${money(o.cents)}` : `You owe ${name} ${money(o.cents)}`;
        return o.youOwe ? `${name} owes ${them} ${money(o.cents)}` : `${them} owes ${name} ${money(o.cents)}`;
    });
    const shared = await balanceModel.db.collection('loans').find(sharedLoansFilter(member), { projection: { lender: 1, borrower: 1 } }).toArray();
    const loanPeople = [...new Set(shared.map((l) => String(member.equals(l.lender) ? l.borrower : l.lender)))];
    const loanNames = loanPeople.length
        ? await balanceModel.db.collection('users').find({ _id: { $in: loanPeople.map((id) => new mongoose.Types.ObjectId(id)) } }, { projection: { name: 1 } }).toArray()
        : [];
    const loansSplit = loanPeople.map((id) => firstOf(String(loanNames.find((u) => String(u._id) === id)?.name ?? 'Someone')));

    const steps: ExitStep[] = [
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

    return { steps, billsGoing, toLoans, loansSplit };
}

/** What leaving did to loans, for each other person, so they can be told */
export type ExitLoanNews = { userId: string; name: string; owedCents: number; theyOwe: boolean; split: number }[];

/**
 * Checks someone can leave and tidies their bills and money. A bill someone else pays that's split with only
 * them blocks it (it would be split with no one). Then:
 *  - money owed either way becomes loans: one private copy each, noted as left over from the house, and their
 *    balance with everyone goes to zero
 *  - every loan they're on with someone else in the app splits into a private copy each
 *  - every bill they pay goes with them as their own (no house, split with only them; others come off it),
 *    and they're taken off the split of every bill others pay (paused and ended ones too); a bill left with
 *    only its payer becomes that payer's own. Past costs keep them by name.
 * Returns what happened to loans, per other person, for the notifications (sent after the save).
 */
export async function prepareMemberExit({ balanceModel, billingModel, houseId, memberId, name, session }: ExitArgs) {
    const house = new mongoose.Types.ObjectId(String(houseId));
    const member = new mongoose.Types.ObjectId(String(memberId));
    const you = name === null;
    const who = you ? 'You' : name || 'This member';
    const problems: string[] = [];

    const { owing, onlyThemBills } = await exitBlockers({ balanceModel, billingModel, houseId: house, memberId: member, session });

    // A running bill someone else pays, split with only them
    if (onlyThemBills.length) {
        const list = onlyThemBills.join(', ');
        problems.push(
            `${onlyThemBills.length === 1 ? 'The bill' : 'The bills'} ${list} ${onlyThemBills.length === 1 ? 'is' : 'are'} only split with ${you ? 'you' : who}. Change who ${onlyThemBills.length === 1 ? "it's" : "they're"} split with first.`,
        );
    }

    if (problems.length) throw new Error(problems.join(' '));

    const news = await moveMoneyToLoans({ balanceModel, house, member, owing, session });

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

    // Their money in this house has just become loans, so the costs and payments it came from are fixed
    // for good: changing or deleting one would move money that's already in a loan. Marked here rather
    // than worked out from who's in the house, so it stays fixed if they ever join again.
    const lockedAt = new Date();
    await balanceModel.db.collection('costs').updateMany(
        { house, lockedAt: null, $or: [{ paidBy: member }, { sharedBy: member }] },
        { $set: { lockedAt } },
        { session },
    );
    await balanceModel.db.collection('settlements').updateMany(
        { house, lockedAt: null, $or: [{ fromUser: member }, { toUser: member }] },
        { $set: { lockedAt } },
        { session },
    );
    return news;
}

/** Fixed for good when someone on it left the house (see prepareMemberExit): amount, payer, split can't change */
export function isExitLocked(doc: any): boolean {
    const at = typeof doc?.get === 'function' ? doc.get('lockedAt', null, { strict: false }) : doc?.lockedAt;
    return !!at;
}

/** Money owed becomes a private loan each; loans with other people split into a copy each */
async function moveMoneyToLoans({ balanceModel, house, member, owing, session }: {
    balanceModel: Model<Balance>;
    house: Types.ObjectId;
    member: Types.ObjectId;
    owing: { userId: string; name: string; cents: number; youOwe: boolean }[];
    session: ClientSession;
}): Promise<ExitLoanNews> {
    const db = balanceModel.db;
    const houseDoc = await db.collection('houses').findOne({ _id: house }, { projection: { name: 1 }, session });
    const fromHouse = String(houseDoc?.name ?? '').trim() || 'your old house';

    const shared = await db.collection('loans').find(sharedLoansFilter(member), { session }).toArray();
    const ids = [...new Set([String(member), ...owing.map((o) => o.userId), ...shared.flatMap((l) => [String(l.lender), String(l.borrower)])])];
    const users = await db.collection('users').find({ _id: { $in: ids.map((id) => new mongoose.Types.ObjectId(id)) } }, { projection: { name: 1 }, session }).toArray();
    const names = new Map(users.map((u) => [String(u._id), String(u.name ?? '').trim() || 'Someone']));
    const memberName = names.get(String(member)) ?? 'Someone';

    const news = new Map<string, ExitLoanNews[number]>();
    const entry = (userId: string) => {
        if (!news.has(userId)) news.set(userId, { userId, name: names.get(userId) ?? 'Someone', owedCents: 0, theyOwe: false, split: 0 });
        return news.get(userId)!;
    };

    // Loans they're both on first, so the new leftover loans below aren't split again
    for (const loan of shared) {
        const other = await splitSharedLoan(db, loan, names, fromHouse, session, member);
        if (other) entry(String(other)).split += 1;
    }

    const docs = owing.flatMap((o) => {
        const other = new mongoose.Types.ObjectId(o.userId);
        const e = entry(o.userId);
        e.owedCents = o.cents;
        e.theyOwe = !o.youOwe; // the other person owes the one leaving
        return [
            leftoverLoan({ keeper: member, owedToKeeper: !o.youOwe, otherName: names.get(o.userId) ?? 'Someone', cents: o.cents, fromHouse }),
            leftoverLoan({ keeper: other, owedToKeeper: o.youOwe, otherName: memberName, cents: o.cents, fromHouse }),
        ];
    });
    if (docs.length) await db.collection('loans').insertMany(docs, { session });
    // Their balance with everyone is now zero: it's all in the loans
    await balanceModel.deleteMany({ house, $or: [{ from: member }, { to: member }] }, { session });

    return [...news.values()];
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

/**
 * Once, for houses from before costs were marked on leaving: a house cost or confirmed payment with
 * someone on it who's no longer in that house gets the same lock prepareMemberExit adds today, so it stays
 * fixed if they join again. Houses that are gone are left alone (nobody can open their costs).
 * Recorded in `migrations` so it runs only once; safe to run again (it only fills in missing marks).
 */
export async function backfillExitLocks(connection: mongoose.Connection): Promise<{ costs: number; payments: number } | null> {
    const db = connection.db;
    const key = 'exit-locks-backfill';
    if (await db.collection('migrations').findOne({ _id: key as any })) return null;

    let costs = 0;
    let payments = 0;
    const lockedAt = new Date();
    const houses = await db.collection('houses').find({}, { projection: { members: 1 } }).toArray();
    for (const h of houses) {
        const members = ((h.members ?? []) as Types.ObjectId[]).map(id => new mongoose.Types.ObjectId(String(id)));
        // someone on it isn't a member now: the payer, or anyone it's split with
        const c = await db.collection('costs').updateMany(
            {
                house: h._id,
                lockedAt: null,
                $or: [{ paidBy: { $nin: members } }, { sharedBy: { $elemMatch: { $nin: members } } }],
            },
            { $set: { lockedAt } },
        );
        costs += c.modifiedCount;
        const p = await db.collection('settlements').updateMany(
            {
                house: h._id,
                lockedAt: null,
                open: { $ne: true },
                $or: [{ fromUser: { $nin: members } }, { toUser: { $nin: members } }],
            },
            { $set: { lockedAt } },
        );
        payments += p.modifiedCount;
    }
    await db.collection('migrations').insertOne({ _id: key as any, ranAt: new Date(), costs, payments });
    return { costs, payments };
}
