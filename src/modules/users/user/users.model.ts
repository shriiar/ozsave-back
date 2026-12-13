import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import * as bcrypt from 'bcrypt';

export type UserDocument = User & Document;

@Schema({ timestamps: true, autoIndex: true })
export class User {

	_id: string | mongoose.Types.ObjectId;

	@Prop({
		required: [true, 'Name is required'],
		minlength: [3, 'Name must be at least 3 characters long'],
		trim: true,
	})
	name: string;

	@Prop({ required: true, unique: true, trim: true, lowercase: true })
	email: string;

	// Empty for people who only sign in with Google or Apple
	@Prop({ required: false, minlength: 6 })
	password?: string;

	/** Google's id for this person ("sub"), set once they sign in with Google */
	@Prop({ type: String, unique: true, sparse: true, select: false })
	googleId?: string;

	/** Apple's id for this person ("sub"), set once they sign in with Apple */
	@Prop({ type: String, unique: true, sparse: true, select: false })
	appleId?: string;

	@Prop({
		required: false,
		enum: {
			values: ['super-admin', 'admin', 'user'],
			message: 'Role is: super-admin, admin or user',
		},
		default: 'user',
	})
	role: string;

	@Prop({ required: false, default: null })
	imageUrl: string;

	@Prop({
		required: false,
		default: null,
		type: mongoose.Schema.Types.ObjectId,
		ref: 'House',
	})
	house: mongoose.Types.ObjectId;

	@Prop({
		required: false,
		default: [],
		type: [mongoose.Schema.Types.ObjectId],
		ref: 'House',
	})
	houseInvitations: mongoose.Types.ObjectId[];

	@Prop({ required: true, default: false })
	isVerified: boolean;

	/** Goes up by one to sign this person out everywhere: tokens made before then stop working */
	@Prop({ type: Number, default: 0 })
	tokenVersion: number;

	/** When password reset codes were sent in the last hour (kept here because reset records expire with their code) */
	@Prop({ type: [Date], default: [], select: false })
	resetSends: Date[];

	/** Last "someone tried to sign up with your email" email, so it goes out at most once an hour */
	@Prop({ type: Date, default: null, select: false })
	signupNoticeAt: Date | null;

	/** Expo push tokens of the phones this person is signed in on (a token belongs to one account at a time) */
	@Prop({
		type: [{ token: { type: String, required: true }, platform: { type: String, default: null }, updatedAt: { type: Date, default: Date.now } }],
		default: [],
		select: false,
	})
	pushTokens: { token: string; platform?: string | null; updatedAt: Date }[];

	/** The Profile switch: false stops every push to this person */
	@Prop({ type: Boolean, default: true })
	notificationsEnabled: boolean;

	@Prop({
		required: false,
		type: {
			ai: {
				type: {
					summaryNextRunAt: { type: Date, default: null },
					summary: { type: mongoose.Schema.Types.Mixed, default: null },
				},
				default: {},
			},
		},
		default: {},
	})
	settings?: {
		ai?: {
			summaryNextRunAt?: Date | null;
			summary?: {
				weekly?: {
					summary: string;
					suggestions: string[];
					warning: string;
				};
				fortnightly?: {
					summary: string;
					suggestions: string[];
					warning: string;
				};
				monthly?: {
					summary: string;
					suggestions: string[];
					warning: string;
				};
				historicalComparison?: Record<string, string>;
				overallObservation?: string;
			} | null;
		};
	};

	createdAt: Date;
	updatedAt: Date;
	timezone?: string;
}

export const UserSchema = SchemaFactory.createForClass(User);