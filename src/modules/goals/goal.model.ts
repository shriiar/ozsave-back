// A savings goal: "save $2,000 for a MacBook by 1 March". Only ever the person's own.
//
// What someone has for it now (the bar) comes from two places:
//   - confirmedCents: what they told us, when adding the goal or with "Update what I have"
//   - on top: confirmed income minus bills and costs since then (checkpoint), worked out when the
//     goals are read and never stored. Income only counts here once it's confirmed as received.
// "Update what I have" moves the checkpoint to that day, so nothing is counted twice. There's no
// "add money": the app works it out from income, bills and costs.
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

    /** What they have for it, as they last told us */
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
