import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document, Types } from "mongoose";
import { toCents } from "src/utils";

export type SettlementDocument = Settlement & Document;

// A payment starts as a request from the person paying. It only changes balances
// once the person being paid accepts it. Payments from before requests existed have
// no status and count as accepted.
export const SETTLEMENT_STATUS = {
  pending: "pending",
  accepted: "accepted",
  rejected: "rejected",
} as const;
export type SettlementStatus = (typeof SETTLEMENT_STATUS)[keyof typeof SETTLEMENT_STATUS];

@Schema({ timestamps: true, autoIndex: true })
export class Settlement {
  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: "House",
    required: true,
    index: true,
  })
  house: Types.ObjectId;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  })
  fromUser: Types.ObjectId;

  @Prop({
    type: mongoose.Schema.Types.ObjectId,
    ref: "User",
    required: true,
    index: true,
  })
  toUser: Types.ObjectId;

  @Prop({ type: Date, default: Date.now, index: true })
  date: Date;

  @Prop({ type: Number, required: true, min: 1 })
  amountCents: number;

  @Prop({ type: String, default: null, trim: true })
  note?: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  updatedBy: Types.ObjectId;

  @Prop({ type: String, enum: Object.values(SETTLEMENT_STATUS), default: SETTLEMENT_STATUS.accepted, index: true })
  status: SettlementStatus;

  /** true while the request is pending or rejected (still the payer's to change or cancel); one per pair */
  @Prop({ type: Boolean, default: undefined })
  open?: boolean;

  /** set when one of the two left the house and what was owed became a loan: can't be deleted any more */
  @Prop({ type: Date, default: undefined })
  lockedAt?: Date;

  /** when the person being paid accepted or rejected it */
  @Prop({ type: Date, default: null })
  respondedAt?: Date | null;

  createdAt: Date;
  updatedAt: Date;
}

export const SettlementSchema = SchemaFactory.createForClass(Settlement);

// convenience virtual in dollars
SettlementSchema.virtual("amount")
  .get(function (this: any) {
    const cents = typeof this.amountCents === "number" ? this.amountCents : 0;
    return Number((cents / 100).toFixed(2));
  })
  .set(function (this: any, value: number) {
    this.amountCents = toCents(Number(value));
  });

SettlementSchema.set("toJSON", {
  virtuals: true,
  transform: (_doc, ret) => ret,
});
SettlementSchema.set("toObject", { virtuals: true });

// hard safety: disallow fromUser == toUser
SettlementSchema.index(
  { house: 1, fromUser: 1, toUser: 1, date: -1 },
  { name: "settlement_house_from_to_date" }
);

SettlementSchema.index({ house: 1, date: -1 });
SettlementSchema.index({ house: 1, fromUser: 1, date: -1 });
SettlementSchema.index({ house: 1, toUser: 1, date: -1 });
// at most one open request from one person to another
SettlementSchema.index(
  { fromUser: 1, toUser: 1 },
  { unique: true, partialFilterExpression: { open: true }, name: "settlement_one_open_request" }
);