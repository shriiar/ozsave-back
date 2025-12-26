// import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
// import { Document, Types } from 'mongoose';

// export type AnalyticsDocument = Analytics & Document;

// @Schema({ timestamps: true, autoIndex: true })
// export class Analytics {
//   @Prop({ type: Types.ObjectId, ref: 'House', required: true })
//   house: Types.ObjectId;

//   @Prop({ type: Date, required: true })
//   day: Date;

//   @Prop({ type: String, required: true, trim: true })
//   dayKey: string; // e.g. '2023-10-01'

//   @Prop({
//     type: {
//       amountCents: { type: Number, required: true, default: 0 },
//       count: { type: Number, required: true, default: 0 },
//     },
//     default: { amountCents: 0, count: 0 },
//   })
//   totals: {
//     amountCents: number;
//     count: number;
//   };

//   @Prop({ type: Map, of: Number, default: {} })
//   paidBy: Map<string, number>;

//   createdAt: Date;
//   updatedAt: Date;
// }

// export const AnalyticsSchema = SchemaFactory.createForClass(Analytics);

// // indexes
// AnalyticsSchema.index({ house: 1, dayKey: 1 }, { unique: true });
// AnalyticsSchema.index({ house: 1, day: -1 });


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
      // EXPENSE / COST BUCKET
      cost: {
        amountCents: { type: Number, required: true, default: 0 },
        count: { type: Number, required: true, default: 0 },
      },
      // INCOME BUCKET
      income: {
        amountCents: { type: Number, required: true, default: 0 },
        count: { type: Number, required: true, default: 0 },
      },
    },
    default: {
      cost: { amountCents: 0, count: 0 },
      income: { amountCents: 0, count: 0 },
    },
  })
  totals: {
    cost: {
      amountCents: number;
      count: number;
    };
    income: {
      amountCents: number;
      count: number;
    };
  };

  // who paid costs (existing behaviour)
  @Prop({ type: Map, of: Number, default: {} })
  costPaidBy: Map<string, number>; // userId -> total costCents

  // who received income
  @Prop({ type: Map, of: Number, default: {} })
  incomeByUser: Map<string, number>; // userId -> total incomeCents

  createdAt: Date;
  updatedAt: Date;
}

export const AnalyticsSchema = SchemaFactory.createForClass(Analytics);

// indexes
AnalyticsSchema.index({ house: 1, dayKey: 1 }, { unique: true });
AnalyticsSchema.index({ house: 1, day: -1 });