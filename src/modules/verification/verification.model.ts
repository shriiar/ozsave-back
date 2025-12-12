// verification.schema.ts
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document } from "mongoose";

export type VerificationDocument = Verification & Document;

@Schema({ timestamps: true, autoIndex: true })
export class Verification {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  user: mongoose.Types.ObjectId;

  @Prop({ type: String, required: true })
  code: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  createdAt: Date;
  updatedAt: Date;
}

export const VerificationSchema = SchemaFactory.createForClass(Verification);

// enforce only one doc per user at any time
VerificationSchema.index({ user: 1 }, { unique: true });

// TTL delete when expiresAt passes
VerificationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });