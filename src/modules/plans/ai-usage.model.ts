// How many times a person used an AI feature on one day. One row per person, day and feature.
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document } from "mongoose";

export type AiUsageDocument = AiUsage & Document;

@Schema({ timestamps: true, autoIndex: true })
export class AiUsage {
	@Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
	user: mongoose.Types.ObjectId;

	/** The day in Australia, 'YYYY-MM-DD' */
	@Prop({ type: String, required: true })
	day: string;

	/** e.g. 'receipt-scan' */
	@Prop({ type: String, required: true })
	feature: string;

	@Prop({ type: Number, default: 0 })
	count: number;

	createdAt: Date;
	updatedAt: Date;
}

export const AiUsageSchema = SchemaFactory.createForClass(AiUsage);

AiUsageSchema.index({ user: 1, day: 1, feature: 1 }, { unique: true });
// Old days are no use after a while
AiUsageSchema.index({ createdAt: 1 }, { expireAfterSeconds: 60 * 60 * 24 * 90 });
