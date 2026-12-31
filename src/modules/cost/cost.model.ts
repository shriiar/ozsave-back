import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';
import { CostCategory } from './cost.interface';
import { toCents } from 'src/utils';

export type CostDocument = Cost & Document;

@Schema({ timestamps: false, _id: false })
export class File {
    @Prop({ type: String, required: true }) id: string;
    @Prop({ type: String, required: true }) name: string;
    @Prop({ type: String, required: true }) mimeType: string;
    @Prop({ type: Number, required: true }) size: number;
}
const FileSchema = SchemaFactory.createForClass(File);

@Schema({ timestamps: true, autoIndex: true })
export class Cost {
    @Prop({
        required: [true, 'Cost name is required'],
        minlength: [3, 'Cost name must be at least 3 chars'],
        maxlength: [20, 'Cost name must be ≤20 chars'],
        trim: true,
    })
    name: string;

    @Prop({ type: Date, default: Date.now })
    date: Date;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
    paidBy: Types.ObjectId;

    @Prop({ type: [mongoose.Schema.Types.ObjectId], ref: 'User', required: true })
    sharedBy: Types.ObjectId[];

    @Prop({ type: Number, required: true, min: 0 })
    amountCents: number;

    @Prop({
        type: String,
        enum: Object.values(CostCategory),
        default: CostCategory.other,
        index: true
    })
    category: CostCategory;

    @Prop({ required: false, type: [FileSchema], default: [] })
    files: File[];

    @Prop({ required: false, default: null })
    notes: string;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
    addedBy: Types.ObjectId;

    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true })
    updatedBy: Types.ObjectId;

    // Only a cost shared with someone else belongs to a house. A cost that's only yours (you paid, only you
    // share it) is personal: house is null and it follows you between houses, like income.
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'House', required: false, default: null })
    house: Types.ObjectId | null;

    // The bill that made this cost, when a bill's due day made it (null for costs people add). Goals use it
    // to tell bills apart from everyday spending, even after the bill's name or amount changes.
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Billing', required: false, default: null })
    billing: Types.ObjectId | null;

    // The phone's own tag for a cost it added (see CostItemDto.clientId): a repeated add with the same tag
    // from the same person is ignored. Older costs and costs from bills don't have one.
    @Prop({ type: String, required: false })
    clientId?: string;

    // Set when someone on this house cost left the house and what they owed became a loan: its amount,
    // payer and split are fixed for good, even if they join again (see prepareMemberExit)
    @Prop({ type: Date, required: false, default: undefined })
    lockedAt?: Date;

    createdAt: Date;
    updatedAt: Date;
}

export const CostSchema = SchemaFactory.createForClass(Cost);

// convenience virtual in dollars for reads/writes on doc instances
CostSchema.virtual('amount')
    .get(function (this: any) {
        const cents = typeof this.amountCents === 'number' ? this.amountCents : 0;
        return Number((cents / 100).toFixed(2));
    })
    .set(function (this: any, value: number) {
        this.amountCents = toCents(Number(value));
    });

// return dollars to clients while keeping amountCents if you want to debug
CostSchema.set('toJSON', {
    virtuals: true,
    transform: (_doc, ret) => {
        // amount virtual already in dollars
        // if you want to hide raw cents from the API, uncomment next line
        // delete ret.amountCents;
        return ret;
    }
});
CostSchema.set('toObject', { virtuals: true });

CostSchema.index({ house: 1, date: -1 });
CostSchema.index({ house: 1, paidBy: 1, date: -1 });
CostSchema.index({ house: 1, sharedBy: 1, date: -1 });
// personal costs (house: null) are looked up by their owner
CostSchema.index({ paidBy: 1, date: -1 });
// One cost per phone tag per person, so a repeated add can't make a second copy even at the same moment
CostSchema.index(
    { addedBy: 1, clientId: 1 },
    { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } },
);