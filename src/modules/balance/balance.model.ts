import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export type BalanceDocument = Balance & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Balance {

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    from: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    to: mongoose.Types.ObjectId;

    @Prop({ required: true })
    amount: number;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'House',
        required: true,
    })
    house: mongoose.Types.ObjectId;

    // @Prop({ default: 'AUD' })
    // currency: string; // optional currency, default to AUD

    createdAt: Date;
    updatedAt: Date;
}

export const BalanceSchema = SchemaFactory.createForClass(Balance);

// Optional: unique compound index to avoid duplicates
BalanceSchema.index({ from: 1, to: 1, house: 1 }, { unique: true });