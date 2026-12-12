import { forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { Verification } from '../verification.model';
import { IFullUser, IUser } from 'src/modules/users/user/users.interface';
import * as crypto from "crypto";
import { AuthService } from 'src/modules/auth/services/auth.service';
import { EmailService } from 'src/modules/email/services/email.service';
import envConfig from 'src/common/config/envConfig';
import { codeEmail } from 'src/modules/email/templates/code-email';

const hash = (v: string) => crypto.createHash("sha256").update(v).digest("hex");
export const CODE_TTL_MS = 5 * 60 * 1000; // 5 minutes

@Injectable()
export class VerificationService {

    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(Verification.name) private readonly verificationModel: Model<Verification>,
        @Inject(forwardRef(() => AuthService)) private readonly authService: AuthService,
        private readonly emailService: EmailService,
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
      
        await verification.save({ session });
      
        return code;
    }

    async resendVerification(email: string) {
        const session = await this.connection.startSession();
    
        let user;
        let code;
    
        try {
            session.startTransaction();
    
            user = await this.userModel.findOne({ email }).session(session).lean();
            if (!user) throw new Error("User not found, Please register first");
    
            // remove old codes
            await this.verificationModel.deleteMany({ user: user._id }).session(session);
    
            // create new one (returns raw code, stores hashed)
            code = await this.sendVerificationEmail(user, session);
    
            await session.commitTransaction();
        } catch (err) {
            await session.abortTransaction();
            throw err;
        } finally {
            session.endSession();
        }
    
        // after commit → send email safely
        try {
            const mail = codeEmail('signup', { name: user.name, code, minutes: CODE_TTL_MS / 60000 });
            await this.emailService.sendEmail({
                toEmail: user.email,
                toName: user.name,
                subject: mail.subject,
                htmlContent: mail.html,
                textContent: mail.text,
                // templateId: envConfig().BREVO_VERIFICATION_TEMPLATE_ID as number,
                params: { code, name: user.name },
            });
        } catch (emailErr) {
            console.error("Resend email failed:", emailErr);
    
            // rollback verification to keep consistent state
            await this.verificationModel.deleteMany({ user: user._id });
    
            throw new Error("VERIFICATION_EMAIL_FAILED");
        }
    
        return { message: "Verification code resent." };
    }

    async verifyUser(code: string, email: string) {

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            const user = await this.userModel.findOne({ email }).session(session).lean();
            if (!user) throw new Error("User not found, Please register first");

            const verification = await this.verificationModel.findOne({ user: user._id }).session(session).lean();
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
