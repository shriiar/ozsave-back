import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type AnalyticsDocument = Analytics & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Analytics {
  @Prop({ type: Types.ObjectId, ref: 'House', required: true })
  house: Types.ObjectId;

  @Prop({ type: Date, required: true })
  day: Date;

  @Prop({ type: String, required: true, trim: true })
  dayKey: string; // e.g. '2023-10-01'

  @Prop({
    type: {
      amountCents: { type: Number, required: true, default: 0 },
      count: { type: Number, required: true, default: 0 },
    },
    default: { amountCents: 0, count: 0 },
  })
  totals: {
    amountCents: number;
    count: number;
  };

  @Prop({ type: Map, of: Number, default: {} })
  paidBy: Map<string, number>;

  createdAt: Date;
  updatedAt: Date;
}

export const AnalyticsSchema = SchemaFactory.createForClass(Analytics);

// indexes
AnalyticsSchema.index({ house: 1, dayKey: 1 }, { unique: true });
AnalyticsSchema.index({ house: 1, day: -1 });