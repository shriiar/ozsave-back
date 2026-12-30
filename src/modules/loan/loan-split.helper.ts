// src/modules/loan/loan-split.helper.ts
//
// Leaving a house means being on your own: nothing ties you to the people in it any more. So when someone
// leaves (or is removed, or deletes their account):
//   - what's still owed between them and a housemate ("who owes whom") becomes two loans, one each, each
//     private like a loan with someone outside the app ("Ben"), noted as left over from the house
//   - a loan both of them are on splits the same way: each keeps their own copy, with the total, what's been
//     paid and the payments so far, and from then on only updates their own
// Also used once at start-up for loans from before this rule, between people who aren't housemates any more.
import mongoose, { ClientSession, Types } from 'mongoose';

const oid = (v: any) => new mongoose.Types.ObjectId(String(v?._id ?? v));
const same = (a: any, b: any) => !!a && !!b && String(a?._id ?? a) === String(b?._id ?? b);

/** One person's side of a loan, with the other side as a name only */
function privateSide(loan: any, keeper: Types.ObjectId, otherName: string, fromHouse: string | null) {
    const lending = same(loan.lender, keeper);
    return {
        owner: keeper,
        lender: lending ? keeper : null,
        borrower: lending ? null : keeper,
        otherName,
        fromHouse,
    };
}

/**
 * Splits one loan that two people in the app are both on into two private copies. The one who stays in the
 * house keeps the original (same id, so it carries on as it was on their phone) and the one `leaving` gets a
 * new one; with nobody leaving (start-up), the person who added it keeps the original.
 * Returns the id of the person who isn't `leaving` (the other person), or null when it wasn't a loan between two people.
 */
export async function splitSharedLoan(
    connection: mongoose.Connection,
    loan: any,
    names: Map<string, string>,
    fromHouse: string | null,
    session?: ClientSession,
    leaving?: Types.ObjectId,
) {
    if (!loan?.lender || !loan?.borrower) return null;
    const loans = connection.collection('loans');
    const lender = oid(loan.lender);
    const borrower = oid(loan.borrower);
    const keeper = leaving ? (leaving.equals(lender) ? borrower : lender) : same(loan.owner, borrower) ? borrower : lender;
    const other = keeper.equals(lender) ? borrower : lender;
    const nameOf = (id: Types.ObjectId) => names.get(String(id))?.trim() || 'Someone';

    // The phone's tag stays only with the person whose phone added it
    const keepTag = same(loan.owner, keeper) && loan.clientId;
    await loans.updateOne(
        { _id: loan._id },
        { $set: { ...privateSide(loan, keeper, nameOf(other), fromHouse), updatedAt: new Date() }, ...(keepTag || !loan.clientId ? {} : { $unset: { clientId: 1 } }) },
        { session },
    );
    const { _id, clientId, ...rest } = loan;
    await loans.insertOne(
        {
            ...rest,
            ...privateSide(loan, other, nameOf(keeper), fromHouse),
            paybacks: (loan.paybacks ?? []).map((p: any) => ({ ...p })),
            updatedAt: new Date(),
        },
        { session },
    );
    return leaving ? keeper : other;
}

/** A balance turned into a loan: one private loan for one of the two people */
export function leftoverLoan(args: {
    keeper: Types.ObjectId;
    /** the keeper is owed the money (they're the lender) */
    owedToKeeper: boolean;
    otherName: string;
    cents: number;
    fromHouse: string;
}) {
    const now = new Date();
    return {
        owner: args.keeper,
        lender: args.owedToKeeper ? args.keeper : null,
        borrower: args.owedToKeeper ? null : args.keeper,
        otherName: args.otherName,
        amountCents: args.cents,
        paidCents: 0,
        forgivenCents: 0,
        note: null,
        dueDate: null,
        status: 'active',
        paybacks: [],
        respondedAt: null,
        closedAt: null,
        remindedAt: null,
        fromHouse: args.fromHouse,
        leftover: true,
        createdAt: now,
        updatedAt: now,
    };
}
