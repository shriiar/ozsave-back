// A loan: money one housemate lends another. It's a private deal between the two of them, so it never
// touches costs, the house balance ("who pays who"), spending, the dashboard or goals, and only the
// lender and the borrower ever see it.
//
//   waiting   the lender added it; the borrower hasn't said it's right yet (it counts for nothing yet)
//   declined  the borrower said it isn't right; the lender can change it and send it again, or cancel it
//   active    the borrower confirmed it; paybacks count against it
//   repaid    paid back in full
//   forgiven  the lender let the rest go ("Forget the rest")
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

/** A loan still being sorted out: it blocks leaving the house (waiting and declined ones are just cancelled) */
export const OPEN_LOAN: LoanStatus[] = [LOAN_STATUS.active];

export const PAYBACK_STATUS = {
  /** the borrower says they paid it; the lender hasn't accepted it yet */
  waiting: "waiting",
  accepted: "accepted",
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

  @Prop({ type: String, enum: Object.values(PAYBACK_STATUS), required: true })
  status: PaybackStatus;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  /** The borrower (a payback they say they made) or the lender ("Cara paid me back", counts at once) */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;
}
export const PaybackSchema = SchemaFactory.createForClass(Payback);

@Schema({ timestamps: true, autoIndex: true })
export class Loan {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "House", required: true, index: true })
  house: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  lender: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  borrower: Types.ObjectId;

  @Prop({ type: Number, required: true, min: 1 })
  amountCents: number;

  /** Sum of the accepted paybacks */
  @Prop({ type: Number, default: 0, min: 0 })
  paidCents: number;

  /** What was let go with "Forget the rest" */
  @Prop({ type: Number, default: 0, min: 0 })
  forgivenCents: number;

  @Prop({ type: String, default: null, trim: true })
  note?: string | null;

  /** "Pay back by" (optional), a day: YYYY-MM-DD */
  @Prop({ type: String, default: null })
  dueDate?: string | null;

  @Prop({ type: String, enum: Object.values(LOAN_STATUS), default: LOAN_STATUS.waiting, index: true })
  status: LoanStatus;

  @Prop({ type: [PaybackSchema], default: [] })
  paybacks: Payback[];

  /** When the borrower confirmed or declined it */
  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;

  /** When it was paid back in full or forgiven */
  @Prop({ type: Date, default: null })
  closedAt?: Date | null;

  /** When the "pay back by" reminder went out (once per date) */
  @Prop({ type: Date, default: null })
  remindedAt?: Date | null;

  /** The lender's phone tag: sending the same add again returns this loan instead of a second one */
  @Prop({ type: String, default: undefined })
  clientId?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const LoanSchema = SchemaFactory.createForClass(Loan);

LoanSchema.index({ house: 1, lender: 1, status: 1 });
LoanSchema.index({ house: 1, borrower: 1, status: 1 });
LoanSchema.index({ lender: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: "string" } }, name: "loan_lender_clientId" });
