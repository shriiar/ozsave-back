import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type BillingDocument = Billing & Document;

@Schema({ timestamps: false, _id: false })
export class File {
    @Prop({ type: String, required: true }) id: string;
    @Prop({ type: String, required: true }) name: string;
    @Prop({ type: String, required: true }) mimeType: string;
    @Prop({ type: Number, required: true }) size: number;
}
const FileSchema = SchemaFactory.createForClass(File);

export enum BillingFrequency {
  weekly = 'weekly',
  monthly = 'monthly',
  yearly = 'yearly',
}

@Schema({ timestamps: true, autoIndex: true })
export class Billing {
  @Prop({
    required: [true, 'Billing name is required'],
    minlength: [3, 'Billing name must be at least 3 chars'],
    maxlength: [20, 'Billing name must be ≤20 chars'],
    trim: true,
  })
  name: string;

  /**
   * How much per occurrence, stored in cents (same as Cost)
   */
  @Prop({ type: Number, required: true, min: 0 })
  amountCents: number;

  @Prop({
    type: String,
    enum: Object.values(BillingFrequency),
    required: [true, 'Billing frequency is required'],
  })
  frequency: BillingFrequency;

  /**
   * First date this billing should start applying from.
   * Used as anchor for recurrence calculation.
   */
  @Prop({ type: Date, required: true })
  startDate: Date;

  /**
   * Next time cron should generate a Cost from this Billing.
   */
  @Prop({ type: Date, required: true })
  nextRunAt: Date;

  /**
   * Last time this billing actually generated a Cost.
   */
  @Prop({ type: Date, required: false, default: null })
  lastRunAt: Date | null;

  /**
   * Optional end date – after this no more charges should be created.
   */
  @Prop({ type: Date, required: false, default: null })
  endDate: Date | null;

  /**
   * Active flag so user can “pause” the subscription
   * without deleting it.
   */
  @Prop({ type: Boolean, default: true })
  isActive: boolean;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  paidBy: Types.ObjectId;

  @Prop({ type: [mongoose.Schema.Types.ObjectId], ref: 'User', required: true })
  sharedBy: Types.ObjectId[];

  @Prop({ required: false, type: [FileSchema], default: [] })
  files: File[];

  @Prop({ required: false, default: null })
  notes: string | null;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  updatedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'House', required: true })
  house: Types.ObjectId;

  createdAt: Date;
  updatedAt: Date;
}

export const BillingSchema = SchemaFactory.createForClass(Billing);

// convenience virtual in dollars
BillingSchema.virtual('amount')
  .get(function (this: any) {
    const cents = typeof this.amountCents === 'number' ? this.amountCents : 0;
    return Number((cents / 100).toFixed(2));
  })
  .set(function (this: any, value: number) {
    const n = Number(value);
    this.amountCents = Math.round(Number(n.toFixed(2)) * 100);
  });

BillingSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    return ret;
  },
});
BillingSchema.set('toObject', { virtuals: true });

/**
 * Indexes:
 * - house + nextRunAt: for cron to quickly find what to process
 * - house + isActive: for dashboard queries
 */
BillingSchema.index({ house: 1, nextRunAt: 1, isActive: 1 });
BillingSchema.index({ house: 1, createdAt: -1 });