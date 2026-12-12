// One live password-reset code per person. Kept apart from sign-up verification codes so the two never clash.
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document } from "mongoose";

export type PasswordResetDocument = PasswordReset & Document;

@Schema({ timestamps: true, autoIndex: true })
export class PasswordReset {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  user: mongoose.Types.ObjectId;

  /** sha256 of the 6-digit code */
  @Prop({ type: String, required: true })
  code: string;

  @Prop({ type: Date, required: true })
  expiresAt: Date;

  /** when the email went out, for the wait before another can be sent */
  @Prop({ type: Date, required: true })
  sentAt: Date;

  /** wrong tries on this code */
  @Prop({ type: Number, default: 0 })
  attempts: number;

  createdAt: Date;
  updatedAt: Date;
}

export const PasswordResetSchema = SchemaFactory.createForClass(PasswordReset);

PasswordResetSchema.index({ user: 1 }, { unique: true });
// removed by Mongo once expired
PasswordResetSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
