import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document, Types } from "mongoose";

export type SettlementDocument = Settlement & Document;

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
    const n = Number(value);
    this.amountCents = Math.round(Number(n.toFixed(2)) * 100);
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