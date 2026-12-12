import { BadRequestException, forwardRef, HttpException, HttpStatus, Inject, Injectable, NotFoundException } from '@nestjs/common';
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
export const CODE_RESEND_WAIT_MS = 60 * 1000; // between codes
export const CODE_MAX_SENDS_PER_HOUR = 5;
export const CODE_MAX_TRIES = 5; // wrong tries per code
const HOUR_MS = 60 * 60 * 1000;

const EXPIRED = 'That code has expired. Ask for a new one.';
const TOO_MANY_TRIES = 'Too many wrong tries. Ask for a new code.';
const ALREADY_VERIFIED = 'This email is already verified. Sign in instead.';

const makeCode = () => crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');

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

        const code = makeCode();
        const now = new Date();

        const verification = new this.verificationModel({
          user: user._id,
          code: hash(code),
          expiresAt: new Date(now.getTime() + CODE_TTL_MS),
          sentAt: now,
          attempts: 0,
          recentSends: [now],
        });
      
        await verification.save({ session });
      
        return code;
    }

    async resendVerification(rawEmail: string) {
        const email = String(rawEmail || '').trim().toLowerCase();
        const user = await this.userModel.findOne({ email }).lean();
        if (!user) throw new NotFoundException("We couldn't find an account with this email. Sign up first.");
        if (user.isVerified) throw new BadRequestException(ALREADY_VERIFIED);

        const now = new Date();
        const existing = await this.verificationModel.findOne({ user: user._id }).lean();
        const lastSent = existing ? new Date(existing.sentAt ?? existing.createdAt) : null;

        // one code a minute...
        if (lastSent && now.getTime() - lastSent.getTime() < CODE_RESEND_WAIT_MS) {
            const wait = Math.ceil((CODE_RESEND_WAIT_MS - (now.getTime() - lastSent.getTime())) / 1000);
            throw new HttpException(`Wait ${wait} seconds before asking for another code.`, HttpStatus.TOO_MANY_REQUESTS);
        }
        // ...and a few an hour, so nobody can flood an inbox
        const recentSends = (existing?.recentSends ?? []).filter((d) => now.getTime() - new Date(d).getTime() < HOUR_MS);
        if (recentSends.length >= CODE_MAX_SENDS_PER_HOUR) {
            const oldest = Math.min(...recentSends.map((d) => new Date(d).getTime()));
            const minutes = Math.max(1, Math.ceil((oldest + HOUR_MS - now.getTime()) / 60000));
            throw new HttpException(`Too many codes sent. Try again in ${minutes} minute${minutes === 1 ? '' : 's'}.`, HttpStatus.TOO_MANY_REQUESTS);
        }

        // replace the code in place, keeping the send history for the limits above
        const code = makeCode();
        await this.verificationModel.updateOne(
            { user: user._id },
            {
                $set: {
                    code: hash(code),
                    expiresAt: new Date(now.getTime() + CODE_TTL_MS),
                    sentAt: now,
                    attempts: 0,
                    recentSends: [...recentSends, now],
                },
            },
            { upsert: true },
        );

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
    
            // the code never arrived: let them ask again straight away
            await this.verificationModel.updateOne({ user: user._id }, { $set: { expiresAt: new Date(0), sentAt: new Date(0) }, $pop: { recentSends: 1 } });

            throw new HttpException("Couldn't send the email. Try again in a moment.", HttpStatus.BAD_GATEWAY);
        }
    
        return { message: "Verification code resent.", resendInSeconds: CODE_RESEND_WAIT_MS / 1000 };
    }

    async verifyUser(code: string, rawEmail: string) {
        const email = String(rawEmail || '').trim().toLowerCase();

        // Wrong tries are counted outside the transaction, so they stick even though the request fails
        const found = await this.userModel.findOne({ email }).lean();
        if (!found) throw new NotFoundException("We couldn't find an account with this email. Sign up first.");
        if (found.isVerified) throw new BadRequestException(ALREADY_VERIFIED);

        const current = await this.verificationModel.findOne({ user: found._id }).lean();
        if (!current || current.expiresAt.getTime() <= Date.now()) throw new BadRequestException(EXPIRED);
        if ((current.attempts ?? 0) >= CODE_MAX_TRIES) throw new BadRequestException(TOO_MANY_TRIES);
        if (current.code !== hash(String(code))) {
            const after = await this.verificationModel.findOneAndUpdate(
                { _id: current._id },
                { $inc: { attempts: 1 } },
                { new: true },
            ).lean();
            const left = CODE_MAX_TRIES - (after?.attempts ?? CODE_MAX_TRIES);
            if (left <= 0) throw new BadRequestException(TOO_MANY_TRIES);
            throw new BadRequestException(`That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
        }

        // Start a session
        const session = await this.connection.startSession();
        try {
            // start transaction
            session.startTransaction();

            const user = found;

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
