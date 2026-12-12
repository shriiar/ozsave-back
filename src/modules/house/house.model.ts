import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import mongoose, { Document } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';

export type HouseDocument = House & Document;

@Schema({ timestamps: true, autoIndex: true })
export class House {

	_id: string | mongoose.Types.ObjectId;

	@Prop({ type: String, required: true })
	name: string;

	@Prop({
		required: true,
		type: mongoose.Schema.Types.ObjectId,
		ref: 'User',
	})
	admin: mongoose.Types.ObjectId;

	@Prop({
		required: true,
		default: [],
		type: [mongoose.Schema.Types.ObjectId],
		ref: 'User',
	})
	members: mongoose.Types.ObjectId[];

	@Prop({
		required: false,
		type: [mongoose.Schema.Types.ObjectId],
		ref: 'User',
		default: [],
	})
	memberInvitations: mongoose.Types.ObjectId[];

	/** shareable join code, e.g. K7P4QX; made when first needed for older houses */
	@Prop({ type: String, required: false })
	code?: string;

	createdAt: Date;
	updatedAt: Date;
}

export const HouseSchema = SchemaFactory.createForClass(House);

HouseSchema.index({ code: 1 }, { unique: true, sparse: true });
