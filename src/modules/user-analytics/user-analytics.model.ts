// src/modules/analytics/user-analytics.model.ts

import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document, Types } from 'mongoose';

export type UserAnalyticsDocument = UserAnalytics & Document;

@Schema({ timestamps: true, autoIndex: true })
export class UserAnalytics {
    @Prop({ type: Types.ObjectId, ref: 'User', required: true })
    user: Types.ObjectId;

    // null on a person's own row (income); set on rows for their spending in a house
    @Prop({ type: Types.ObjectId, ref: 'House', required: false, default: null })
    house: Types.ObjectId | null;

    @Prop({ type: Date, required: true })
    day: Date; // bucketed at local midnight -> stored as UTC

    @Prop({ type: String, required: true, trim: true })
    dayKey: string; // 'YYYY-MM-DD' in DEFAULT_TIMEZONE

    @Prop({
        type: {
            cost: {
                amountCents: { type: Number, required: true, default: 0 },
                count: { type: Number, required: true, default: 0 },
            },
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

    @Prop({ type: Map, of: Number, default: {} })
    costByCategory?: Map<string, number>; // category -> cents

    // Optional breakdowns – you can ignore these for now if you want
    @Prop({ type: Map, of: Number, default: {} })
    costByTag?: Map<string, number>; // tag -> cents

    @Prop({ type: Map, of: Number, default: {} })
    incomeByTag?: Map<string, number>; // tag -> cents

    @Prop({ type: Map, of: Number, default: {} })
    incomeBySource?: Map<string, number>; // source -> cents ("manual","import","estimate")

    @Prop({ type: Map, of: Number, default: {} })
    incomeByTypeSource?: Map<string, number>; // "<incomeType>:<source>" -> cents (e.g. "tfn:manual")

    createdAt: Date;
    updatedAt: Date;
}

export const UserAnalyticsSchema = SchemaFactory.createForClass(UserAnalytics);

// 1 doc per (user, house, dayKey)
UserAnalyticsSchema.index({ user: 1, house: 1, dayKey: 1 }, { unique: true });

// main query for dashboard: user over time
UserAnalyticsSchema.index({ user: 1, day: -1 });

// optional: house-level overview if you ever want it
UserAnalyticsSchema.index({ house: 1, day: -1 });