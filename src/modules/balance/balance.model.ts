import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export type BalanceDocument = Balance & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Balance {
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
    from: mongoose.Types.ObjectId;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
    to: mongoose.Types.ObjectId;

    // store integer cents
    @Prop({
        required: true,
        min: [0, 'amountCents must be >= 0'],
        validate: { validator: Number.isInteger, message: 'amountCents must be an integer' },
    })
    amountCents: number;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'House', required: true })
    house: mongoose.Types.ObjectId;

    createdAt: Date;
    updatedAt: Date;
}

export const BalanceSchema = SchemaFactory.createForClass(Balance);

// one doc per directed pair in a house
BalanceSchema.index({ from: 1, to: 1, house: 1 }, { unique: true });
// helpful reads
BalanceSchema.index({ house: 1 });
BalanceSchema.index({ house: 1, from: 1 });
BalanceSchema.index({ house: 1, to: 1 });