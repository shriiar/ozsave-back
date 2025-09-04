import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { Verification } from '../verification.model';
import { IFullUser, IUser } from 'src/modules/users/user/users.interface';
import * as crypto from "crypto";
import { AuthService } from 'src/modules/auth/services/auth.service';

const hash = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
const CODE_TTL_MS = 5 * 60 * 1000;

@Injectable()
export class VerificationService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(Verification.name) private readonly verificationModel: Model<Verification>,
        @Inject(forwardRef(() => AuthService)) private readonly authService: AuthService,
        @InjectConnection() private readonly connection: mongoose.Connection,
    ) { }

    async sendVerificationEmail(user: Partial<IUser>, session?: ClientSession) {

        const code = Math.floor(100000 + Math.random() * 900000).toString();

        const hashedCode = hash(code);
        const expiresAt = new Date(Date.now() + CODE_TTL_MS);

        const verification = new this.verificationModel({
            user: user._id,
            code: hashedCode,
            expiresAt,
        });

        console.log(`Sending verification email to ${user.email} with code ${code}`);

        if (session) {
            await verification.save({ session });
        } else {
            await verification.save();
        }
    }

    async resendVerification(email: string) {

        const user = await this.userModel.findOne({ email }).lean();
        if (!user) throw new Error("User not found, Please register first");

        await this.verificationModel.deleteMany({ user: user._id });

        return await this.sendVerificationEmail(user);
    }

    async verifyUser(code: string, email: string) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            const user = await this.userModel.findOne({ email }).lean();
            if (!user) throw new Error("User not found, Please register first");

            const verification = await this.verificationModel.findOne({ user: user._id }).lean();
            if (!verification) throw new Error("No verification code found, Please request a new one");

            if (verification.code !== hash(code)) throw new Error("Invalid verification code");
            if (verification.expiresAt < new Date()) throw new Error("Verification code expired, Please request a new one");

            await this.userModel.updateOne({ _id: user._id }, { isVerified: true }, { session });
            await this.verificationModel.deleteMany({ user: user._id }, { session });

            // Commit the transaction
            await session.commitTransaction();
            session.endSession();

            return {
                message: "User verified successfully",
                accessToken: this.authService.generateAccessToken(user),
            }
        }
        catch (error) {
            // Abort the transaction in case of an error
            await session.abortTransaction();
            session.endSession();
            throw error;
        }
    }
}
