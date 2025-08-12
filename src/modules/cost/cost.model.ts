import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';

export type CostDocument = Cost & Document;

@Schema({ timestamps: false, _id: false })
export class File {
    @Prop({ type: String, required: true })
    id: string;

    @Prop({ type: String, required: true })
    name: string;

    @Prop({ type: String, required: true })
    mimeType: string;

    @Prop({ type: Number, required: true })
    size: number;
}
const FileSchema = SchemaFactory.createForClass(File);

@Schema({ timestamps: true, autoIndex: true })
export class Cost {
    @Prop({
        required: [true, 'Cost name is required'],
        minlength: [3, 'Cost name must be at least 3 characters long'],
        maxlength: [20, 'Cost name must not be more than 20 characters long'],
        trim: true,
    })
    name: string;

    @Prop({ type: Date, default: Date.now })
    date: Date;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    paidBy: mongoose.Types.ObjectId;

    @Prop({
        type: [mongoose.Schema.Types.ObjectId],
        ref: 'User',
        required: true,
    })
    sharedBy: mongoose.Types.ObjectId[];

    @Prop({ required: true })
    amount: number;

    @Prop({ required: false, type: [FileSchema], default: [] })
    files: File[];

    @Prop({ required: false, default: null })
    notes: string;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    addedBy: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'User',
        required: true,
    })
    updatedBy: mongoose.Types.ObjectId;

    @Prop({
        type: mongoose.Schema.Types.ObjectId,
        ref: 'House',
        required: true,
    })
    house: mongoose.Types.ObjectId;

    createdAt: Date;
    updatedAt: Date;
}
export const CostSchema = SchemaFactory.createForClass(Cost);