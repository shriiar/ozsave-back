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

	@Prop({ required: true, minlength: 6 })
	password: string;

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

	// // ---- Banking (Basiq) link ----
	// @Prop({ required: false, default: null })
	// basiqUserId?: string | null;

	// @Prop({ required: false, default: null })
	// basiqLinkedAt?: Date | null;

	// @Prop({
	// 	required: false,
	// 	default: 'not_linked',
	// 	enum: ['not_linked', 'pending', 'linked', 'error'],
	// })
	// basiqStatus?: 'not_linked' | 'pending' | 'linked' | 'error';

	createdAt: Date;
	updatedAt: Date;
	timezone?: string;
}

export const UserSchema = SchemaFactory.createForClass(User);