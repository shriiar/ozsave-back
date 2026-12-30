import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';
import { BillingFrequency } from './billing.interface';
import { CostCategory } from '../cost/cost.interface';

export type BillingDocument = Billing & Document;

@Schema({ timestamps: false, _id: false })
export class File {
  @Prop({ type: String, required: true }) id: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true }) mimeType: string;
  @Prop({ type: Number, required: true }) size: number;
}
const FileSchema = SchemaFactory.createForClass(File);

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
    enum: Object.values(CostCategory),
    default: CostCategory.other,
    index: true
  })
  category: CostCategory;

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
   * Day of month anchor for monthly and yearly billing.
   * Example: startDate = 2025-01-31 => anchorDayOfMonth = 31
   */
  @Prop({
    type: Number,
    required: true,
    min: 1,
    max: 31,
  })
  anchorDayOfMonth: number;

  /**
   * Month anchor for yearly billing.
   * Example: startDate = 2025-02-29 => anchorMonth = 2, anchorDayOfMonth = 29
   * For weekly and monthly it is not needed.
   */
  @Prop({
    type: Number,
    min: 1,
    max: 12,
    required: function (this: Billing) {
      return this.frequency === BillingFrequency.yearly;
    },
  })
  anchorMonth?: number | null;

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
   * Active flag so user can pause the subscription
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

  // Same rule as a cost: only a bill shared with someone else belongs to a house. A bill only for the person
  // who pays it is personal (house null) and follows them between houses.
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'House', required: false, default: null })
  house: Types.ObjectId | null;

  // The phone's own tag for a bill it added (see AddBillingDto.clientId): a repeated add with the same tag
  // from the same person is ignored. Older bills don't have one.
  @Prop({ type: String, required: false })
  clientId?: string;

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
// One bill per phone tag per person, so a repeated add can't make a second copy even at the same moment
BillingSchema.index(
  { addedBy: 1, clientId: 1 },
  { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } },
);