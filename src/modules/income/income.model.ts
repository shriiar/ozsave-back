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
  confirmed = 'confirmed', // counts in analytics
  pending = 'pending',     // imported/guessed, needs approval
  ignored = 'ignored',     // user declined
}

export enum IncomeSource {
  manual = 'manual',       // user typed it
  import = 'import',       // imported from provider (future)
  estimate = 'estimate',   // generated from shifts (future)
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

  // @Prop({
  //   type: String,
  //   enum: Object.values(IncomeStatus),
  //   default: IncomeStatus.confirmed,
  //   index: true,
  // })
  // status: IncomeStatus;

  @Prop({
    type: String,
    enum: Object.values(IncomeSource),
    default: IncomeSource.manual,
    index: true,
  })
  source: IncomeSource;

  // @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  // receivedBy: Types.ObjectId;

  // @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Job', required: false, default: null })
  // job?: Types.ObjectId | null;

  // @Prop({ type: String, required: false, default: null, index: true })
  // externalRef?: string | null;

  // Optional: quick filtering (“salary”, “cash”, “refund”)
  @Prop({ type: [String], default: [], index: true })
  tags: string[];

  @Prop({ required: false, type: [FileSchema], default: [] })
  files: File[];

  @Prop({ required: false, default: null })
  notes: string;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  addedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
  updatedBy: Types.ObjectId;

  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'House', required: true })
  house: Types.ObjectId;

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
IncomeSchema.index({ house: 1, date: -1 });
IncomeSchema.index({ house: 1, receivedBy: 1, date: -1 });
IncomeSchema.index({ house: 1, status: 1, date: -1 });
IncomeSchema.index({ house: 1, job: 1, date: -1 });
// optional: make externalRef unique per house if you want strict dedupe
// IncomeSchema.index({ house: 1, externalRef: 1 }, { unique: true, sparse: true });