// A savings goal: "save $2,000 for a MacBook by 1 March". Only ever the person's own.
//
// How much is set aside comes from two places:
//   - confirmedCents: what the person told us (added money, or "I've actually saved $X")
//   - an estimate on top: what came in minus what went out since they last told us (checkpoint),
//     worked out when the goals are read and never stored
// Each time they add money or correct the amount, the checkpoint moves to that day, so nothing is
// counted twice.
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type GoalDocument = Goal & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Goal {
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true })
    user: Types.ObjectId;

    @Prop({ type: String, required: true, trim: true, minlength: 3, maxlength: 30 })
    name: string;

    @Prop({ type: Number, required: true, min: 100 })
    targetCents: number;

    /** The day it's needed by, 'YYYY-MM-DD' */
    @Prop({ type: String, required: true })
    deadline: string;

    /** Set aside, as the person last told us */
    @Prop({ type: Number, required: true, min: 0, default: 0 })
    confirmedCents: number;

    /** The day of that; money in and out after it is estimated on top, 'YYYY-MM-DD' */
    @Prop({ type: String, required: true })
    checkpoint: string;

    /** An icon name the app picks from (laptop, plane, school…) */
    @Prop({ type: String, default: null, maxlength: 30 })
    icon: string | null;

    createdAt: Date;
    updatedAt: Date;
}

export const GoalSchema = SchemaFactory.createForClass(Goal);
