// A loan: money lent between two people. It's a private record between them, so it never touches costs,
// the house balance ("who owes whom"), spending, the dashboard or goals.
//
// Who it's with:
//   - a housemate: both people are on it (lender and borrower), both see it
//     and hear about every change
//   - anyone else, by name ("Mum"): only the person who added it is on it; `otherName` is the other side
//     (lender or borrower is null) and only they see it
//   - someone who was a housemate: when one of them leaves the house, a loan both were on splits into a
//     private copy each (fromHouse), and what was still owed between them becomes one too (leftover)
// The person who added it (`owner`) is the only one who can change the total, note or date, or delete it.
// Payments count as soon as they're added. Each person can change or delete the payments they added;
// the owner can change or delete any.
//
//   active    money is still owed
//   repaid    paid back in full (or the owner lowered the total to what's been paid)
//   forgiven  from before: the lender let the rest go ("Forget the rest"); shown like repaid
//   waiting / declined: from before; loans no longer wait to be confirmed (see LoanService.onModuleInit)
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document, Types } from "mongoose";

export type LoanDocument = Loan & Document;

export const LOAN_STATUS = {
  waiting: "waiting",
  declined: "declined",
  active: "active",
  repaid: "repaid",
  forgiven: "forgiven",
} as const;
export type LoanStatus = (typeof LOAN_STATUS)[keyof typeof LOAN_STATUS];

export const PAYBACK_STATUS = {
  /** from before: the borrower said they paid it and the lender hadn't accepted it yet */
  waiting: "waiting",
  /** counts (every payment does now) */
  accepted: "accepted",
  /** from before */
  rejected: "rejected",
} as const;
export type PaybackStatus = (typeof PAYBACK_STATUS)[keyof typeof PAYBACK_STATUS];

@Schema({ _id: true, timestamps: false })
export class Payback {
  _id: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  amountCents: number;

  @Prop({ type: Date, default: Date.now })
  date: Date;

  /** Always "accepted" now (kept so app versions from before still read it) */
  @Prop({ type: String, enum: Object.values(PAYBACK_STATUS), default: PAYBACK_STATUS.accepted })
  status: PaybackStatus;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  /** Who added it: they (and the loan's owner) can change or delete it */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;
}
export const PaybackSchema = SchemaFactory.createForClass(Payback);

@Schema({ timestamps: true, autoIndex: true })
export class Loan {
  /** Who added it: the only one who can change the total, note or date, or delete it */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true, index: true })
  owner: Types.ObjectId;

  /** null when the lender is someone outside the app (otherName) */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", default: null })
  lender: Types.ObjectId | null;

  /** null when the borrower is someone outside the app (otherName) */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", default: null })
  borrower: Types.ObjectId | null;

  /** The other side's name when they aren't in the app ("Mum"); null for a loan between two people in the app */
  @Prop({ type: String, default: null, trim: true })
  otherName?: string | null;

  @Prop({ type: Number, required: true, min: 1 })
  amountCents: number;

  /** Sum of the payments */
  @Prop({ type: Number, default: 0, min: 0 })
  paidCents: number;

  /** From before: what was let go with "Forget the rest" */
  @Prop({ type: Number, default: 0, min: 0 })
  forgivenCents: number;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  /** "Pay back by" (optional), a day: YYYY-MM-DD */
  @Prop({ type: String, default: null })
  dueDate?: string | null;

  @Prop({ type: String, enum: Object.values(LOAN_STATUS), default: LOAN_STATUS.active, index: true })
  status: LoanStatus;

  @Prop({ type: [PaybackSchema], default: [] })
  paybacks: Payback[];

  /** From before: when the borrower confirmed or declined it */
  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;

  /** When it was paid back in full */
  @Prop({ type: Date, default: null })
  closedAt?: Date | null;

  /** When the "pay back by" reminder went out (once per date) */
  @Prop({ type: Date, default: null })
  remindedAt?: Date | null;

  /** The house it came from when someone left it: their loan split into a copy each, or (leftover) what was
   *  still owed in "who owes whom" became a loan. Shown as "From Maple St" / "Left over from Maple St". */
  @Prop({ type: String, default: null })
  fromHouse?: string | null;

  /** What was still owed between housemates when one of them left ("who owes whom"), not money lent */
  @Prop({ type: Boolean, default: false })
  leftover?: boolean;

  /** The phone's tag: sending the same add again returns this loan instead of a second one */
  @Prop({ type: String, default: undefined })
  clientId?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const LoanSchema = SchemaFactory.createForClass(Loan);

LoanSchema.index({ lender: 1, status: 1 });
LoanSchema.index({ borrower: 1, status: 1 });
LoanSchema.index({ owner: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: "string" } }, name: "loan_owner_clientId" });
