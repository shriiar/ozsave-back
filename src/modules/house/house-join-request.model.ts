// A request to join a house, sent with the house's code. One per person at a time.
// A code that matches no house still makes a request (house: null), so a wrong code
// looks exactly like a right one to the sender and houses can't be found by guessing.
import { Prop, Schema, SchemaFactory } from "@nestjs/mongoose";
import mongoose, { Document } from "mongoose";

export type HouseJoinRequestDocument = HouseJoinRequest & Document;

export const JOIN_REQUEST_STATUS = {
  pending: 'pending',
  declined: 'declined',
  /** cancelled by the sender, or dropped when they made a house */
  cancelled: 'cancelled',
} as const;

@Schema({ timestamps: true, autoIndex: true })
export class HouseJoinRequest {
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "User", required: true })
  user: mongoose.Types.ObjectId;

  /** null when the code matched no house */
  @Prop({ type: mongoose.Schema.Types.ObjectId, ref: "House", default: null })
  house: mongoose.Types.ObjectId | null;

  @Prop({ type: String, enum: Object.values(JOIN_REQUEST_STATUS), default: JOIN_REQUEST_STATUS.pending })
  status: string;

  /** when this request was sent */
  @Prop({ type: Date, required: true })
  sentAt: Date;

  /** after this a pending request counts as not approved */
  @Prop({ type: Date, required: true })
  expiresAt: Date;

  /** send times in the last hour, for the rate limit */
  @Prop({ type: [Date], default: [] })
  recentSends: Date[];

  createdAt: Date;
  updatedAt: Date;
}

export const HouseJoinRequestSchema = SchemaFactory.createForClass(HouseJoinRequest);

HouseJoinRequestSchema.index({ user: 1 }, { unique: true });
HouseJoinRequestSchema.index({ house: 1, status: 1 });
