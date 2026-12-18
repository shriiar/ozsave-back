// What a person told us about their spending pattern: whether a light-looking week was normal, and
// which big buys to count as usual spending. One document per person, only ever their own: a
// housemate's answers never change yours.
import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document, Types } from 'mongoose';

export type SpendingPatternNoteDocument = SpendingPatternNote & Document;

@Schema({ _id: false })
export class WeekNote {
    /** The Monday, 'YYYY-MM-DD' */
    @Prop({ type: String, required: true })
    weekStart: string;

    /** quiet: it really was a quiet week · missed: some costs weren't logged · added: a rough amount for what was missed */
    @Prop({ type: String, enum: ['quiet', 'missed', 'added'], required: true })
    answer: 'quiet' | 'missed' | 'added';

    /** With 'added': the rough amount, not a real cost (house balances never see it) */
    @Prop({ type: Number, default: 0, min: 0 })
    amountCents: number;
}
const WeekNoteSchema = SchemaFactory.createForClass(WeekNote);

@Schema({ _id: false })
export class OneOffNote {
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'Cost', required: true })
    cost: Types.ObjectId;

    /** true: count it as usual spending · false: keep it as a one-off */
    @Prop({ type: Boolean, required: true })
    counted: boolean;
}
const OneOffNoteSchema = SchemaFactory.createForClass(OneOffNote);

@Schema({ timestamps: true, autoIndex: true, collection: 'spending_pattern_notes' })
export class SpendingPatternNote {
    @Prop({ type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, unique: true })
    user: Types.ObjectId;

    @Prop({ type: [WeekNoteSchema], default: [] })
    weeks: WeekNote[];

    @Prop({ type: [OneOffNoteSchema], default: [] })
    oneOffs: OneOffNote[];
}

export const SpendingPatternNoteSchema = SchemaFactory.createForClass(SpendingPatternNote);
