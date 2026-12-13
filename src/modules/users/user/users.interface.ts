import mongoose, { mongo, Types } from "mongoose";
import { USER_ROLE } from "./users.constant";

export interface IUser {
	_id?: string | mongoose.Types.ObjectId;
	name: string;
	email: string;
	password: string;

	isVerified: boolean;

	notificationsEnabled?: boolean;

	house?: mongoose.Types.ObjectId;
	houseInvitations?: mongoose.Types.ObjectId[];

	role?: string;
	imageUrl?: string;

	// ---- Banking (Basiq) link ----
	basiqUserId?: string | null;
	basiqLinkedAt?: Date | null;
	basiqStatus?: 'not_linked' | 'pending' | 'linked' | 'error';
}

export interface IFullUser extends IUser {
	_id: string | mongoose.Types.ObjectId;
	role: string;

	house: mongoose.Types.ObjectId;
	houseInvitations: mongoose.Types.ObjectId[];

	timezone: string;
	createdAt: Date;
	updatedAt: Date;
}

export type TUserRole = keyof typeof USER_ROLE;