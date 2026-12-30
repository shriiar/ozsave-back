// A savings goal: "save $2,000 for a MacBook by 1 March". Only ever the person's own.
//
// What someone has for it now (the bar) comes from two places:
//   - confirmedCents: what they told us, when adding the goal or with "Update what I have"
//   - on top: confirmed income minus bills and costs since then (checkpoint), worked out when the
//     goals are read and never stored. Income only counts here once it's confirmed as received.
// "Update what I have" moves the checkpoint to that moment, so nothing is counted twice. Money already in
// a goal is never taken back: spending more than comes in only slows down what gets added next. There's no
// "add money": the app works it out from income, bills and costs.
// A goal stops collecting money on its date. Then the person picks "Give me more time" (a new date; it
// starts again from what it has) or closes it. Closed goals stay as a record ("Finished goals").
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

    /** The moment of the checkpoint: money entered on the checkpoint day after this counts too (null on
     *  goals from before this was kept: then that day is left out) */
    @Prop({ type: Date, default: null })
    checkpointAt: Date | null;

    /** The last day the person told us what they have (adding it, "Update what I have"); the checkpoint
     *  can also move when the app restarts the count (another goal closed, more time) */
    @Prop({ type: String, default: null })
    toldOn: string | null;

    /** Set when the person closes it: it no longer takes money and shows under "Finished goals" */
    @Prop({ type: Date, default: null })
    closedAt: Date | null;

    /** On closing: 'spent' (they used the money) or 'kept' (they still have it: it went to their other goals) */
    @Prop({ type: String, enum: ['spent', 'kept', null], default: null })
    outcome: 'spent' | 'kept' | null;

    /** What it had when closed */
    @Prop({ type: Number, default: null })
    closedSavedCents: number | null;

    /** The goal's reached and the person said "Not yet" (not bought yet): the card stops asking */
    @Prop({ type: Boolean, default: false })
    notYet: boolean;

    /** An icon name the app picks from (laptop, plane, school…) */
    @Prop({ type: String, default: null, maxlength: 30 })
    icon: string | null;

    // The phone's own tag for a goal it added (see AddGoalDto.clientId): the app shows a new goal the moment
    // Save is tapped and sends it behind, so a repeated add with the same tag is the same goal. Older goals
    // don't have one.
    @Prop({ type: String, required: false })
    clientId?: string;

    createdAt: Date;
    updatedAt: Date;
}

export const GoalSchema = SchemaFactory.createForClass(Goal);
// One goal per phone tag per person, so a repeated add can't make a second copy even at the same moment
GoalSchema.index({ user: 1, clientId: 1 }, { unique: true, partialFilterExpression: { clientId: { $type: 'string' } } });
