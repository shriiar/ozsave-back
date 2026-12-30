import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type IncomeDocument = Income & Document;

@Schema({ timestamps: false, _id: false })
export class File {
  @Prop({ type: String, required: true }) id: string;
  @Prop({ type: String, required: true }) name: string;
  @Prop({ type: String, required: true }) mimeType: string;
  @Prop({ type: Number, required: true }) size: number;
}
const FileSchema = SchemaFactory.createForClass(File);

export enum IncomeStatus {
  confirmed = 'confirmed', // received: counts in analytics
  pending = 'pending',     // not here yet (future date) or waiting for the person to confirm it
  ignored = 'ignored',     // "didn't get paid": kept so the payday isn't made again, never counted
}

export enum IncomeSource {
  manual = 'manual',       // user typed it
  import = 'import',       // imported from provider (future)
  estimate = 'estimate',   // generated from shifts (future)
}

export enum IncomeType {
  tfn = 'tfn',     // employed, tax withheld (default)
  abn = 'abn',     // ABN / contractor income
  cash = 'cash',   // cash-in-hand income
}

@Schema({ timestamps: true, autoIndex: true })
export class Income {
  @Prop({
    required: [true, 'Income name is required'],
    minlength: [3, 'Income name must be at least 3 chars'],
    maxlength: [30, 'Income name must be ≤30 chars'],
    trim: true,
  })
  name: string;

  @Prop({ type: Date, default: Date.now })
  date: Date;

  @Prop({ type: Number, required: true, min: 0 })
  amountCents: number;

  @Prop({
    type: String,
    enum: Object.values(IncomeSource),
    default: IncomeSource.manual,
    index: true,
  })
  source: IncomeSource;

  @Prop({
    type: String,
    enum: Object.values(IncomeType),
    default: IncomeType.tfn,
    index: true,
  })
  incomeType: IncomeType;

  // Optional: quick filtering (“salary”, “cash”, “refund”)
  @Prop({ type: [String], default: [], index: true })
  tags: string[];

  @Prop({ required: false, type: [FileSchema], default: [] })
  files: File[];

  @Prop({ required: false, default: null })
  notes: string;

  // Received or not. Only confirmed income counts in the person's analytics.
  @Prop({ type: String, enum: Object.values(IncomeStatus), default: IncomeStatus.confirmed, index: true })
  status: IncomeStatus;

  // The pay this payday came from (null for one-off money)
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Pay', default: null })
  pay: Types.ObjectId | null;

  // The scheduled payday ('YYYY-MM-DD'); stays put when it arrived on another date
  @Prop({ type: String, default: null })
  payday: string | null;

  // When the "did it arrive?" push went out
  @Prop({ type: Date, default: null })
  notifiedAt: Date | null;

  // The phone's own tag for income it added (see AddIncomeDto.clientId): a repeated add with the same tag
  // from the same person is ignored. Older income and paydays don't have one.
  @Prop({ type: String, required: false })
  clientId?: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  updatedBy: Types.ObjectId;

  // No house: income belongs to the person, so it follows them from house to house

  createdAt: Date;
  updatedAt: Date;
}

export const IncomeSchema = SchemaFactory.createForClass(Income);

// dollars virtual
IncomeSchema.virtual('amount')
  .get(function (this: any) {
    const cents = typeof this.amountCents === 'number' ? this.amountCents : 0;
    return Number((cents / 100).toFixed(2));
  })
  .set(function (this: any, value: number) {
    const n = Number(value);
    this.amountCents = Math.round(Number(n.toFixed(2)) * 100);
  });

IncomeSchema.set('toJSON', {
  virtuals: true,
  transform: (_doc, ret) => {
    return ret;
  },
});
IncomeSchema.set('toObject', { virtuals: true });

// indexes (fast lists + filters)
IncomeSchema.index({ addedBy: 1, date: -1 });
// one income per payday of a pay
IncomeSchema.index({ pay: 1, payday: 1 }, { unique: true, partialFilterExpression: { pay: { $type: 'objectId' } } });
IncomeSchema.index({ addedBy: 1, amountCents: -1 });
// one income per phone tag per person (a save sent twice adds it once)
IncomeSchema.index({ addedBy: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
