// A pay the person gets again and again ("Woolworths, about $1,800 every fortnight").
// Each payday becomes an Income with status pending on the day itself; the person then
// confirms it (received, maybe a different amount or date) or says it didn't come.
// Paydays still ahead are worked out from this schedule and never stored.
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export enum PayFrequency {
  weekly = 'weekly',
  fortnightly = 'fortnightly',
  monthly = 'monthly',
}

export type PayDocument = Pay & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Pay {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true })
  user: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true, minlength: 3, maxlength: 30 })
  name: string;

  /** The usual amount; each payday starts with it */
  @Prop({ type: Number, required: true, min: 1 })
  amountCents: number;

  @Prop({ type: String, enum: Object.values(PayFrequency), required: true })
  frequency: PayFrequency;

  /** A payday ('YYYY-MM-DD'); the schedule runs forward from it */
  @Prop({ type: String, required: true })
  anchor: string;

  /** Last day it can pay on ('YYYY-MM-DD'), once stopped; null while it's going */
  @Prop({ type: String, default: null })
  endDayKey: string | null;

  /** Paydays up to and including this day have been turned into incomes */
  @Prop({ type: String, required: true })
  generatedThrough: string;

  @Prop({ type: String, default: null, maxlength: 500 })
  notes: string | null;

  /** The phone's own tag for a pay it set up (see AddPayDto.clientId); older pays don't have one */
  @Prop({ type: String, required: false })
  clientId?: string;

  createdAt: Date;
  updatedAt: Date;
}

export const PaySchema = SchemaFactory.createForClass(Pay);
PaySchema.virtual('amount').get(function (this: any) {
  return Number(((this.amountCents ?? 0) / 100).toFixed(2));
});
PaySchema.set('toJSON', { virtuals: true });
PaySchema.set('toObject', { virtuals: true });
// one pay per phone tag per person (a save sent twice sets the pay up once)
PaySchema.index({ user: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
