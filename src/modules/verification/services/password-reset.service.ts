// Forgot password: email a 6-digit code, check it, then set a new password and sign in.
//
// Limits (enforced here, not just in the app):
//   - a code lasts 10 minutes
//   - another code can be sent 60 seconds after the last one
//   - 5 wrong tries and the code is thrown away
// Asking for a code never says whether the email has an account.
import { BadRequestException, forwardRef, Inject, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import * as crypto from 'crypto';
import { User } from 'src/modules/users/user/users.model';
import { AuthService } from 'src/modules/auth/services/auth.service';
import { EmailService } from 'src/modules/email/services/email.service';
import { hashPassword } from 'src/utils/bcrypt.utils';
import { PasswordReset } from '../password-reset.model';
import { Verification } from '../verification.model';
import { codeEmail } from 'src/modules/email/templates/code-email';

const hash = (v: string) => crypto.createHash('sha256').update(v).digest('hex');

export const RESET_CODE_TTL_MS = 10 * 60 * 1000;
export const RESET_RESEND_WAIT_MS = 60 * 1000;
export const RESET_MAX_TRIES = 5;
export const RESET_MAX_SENDS_PER_HOUR = 5;
const HOUR_MS = 60 * 60 * 1000;

const SENT = "If an account uses this email, we've sent it a code.";
const WRONG_OR_EXPIRED = 'That code has expired. Ask for a new one.';
const TOO_MANY = 'Too many wrong tries. Ask for a new code.';

@Injectable()
export class PasswordResetService {
    constructor(
        @InjectModel(User.name) private readonly userModel: Model<User>,
        @InjectModel(PasswordReset.name) private readonly resetModel: Model<PasswordReset>,
        @InjectModel(Verification.name) private readonly verificationModel: Model<Verification>,
        @Inject(forwardRef(() => AuthService)) private readonly authService: AuthService,
        private readonly emailService: EmailService,
    ) { }

    async forgot(rawEmail: string) {
        const email = rawEmail.trim().toLowerCase();
        const sent = (waitSeconds = RESET_RESEND_WAIT_MS / 1000) => ({ message: SENT, resendInSeconds: waitSeconds });

        const user = await this.userModel.findOne({ email }).select('+resetSends').lean();
        if (!user) return sent();

        // a few codes an hour, so nobody can keep fishing for one (same quiet reply)
        const now = new Date();
        const recentSends = (user.resetSends ?? []).filter((d) => now.getTime() - new Date(d).getTime() < HOUR_MS);
        if (recentSends.length >= RESET_MAX_SENDS_PER_HOUR) {
            const oldest = Math.min(...recentSends.map((d) => new Date(d).getTime()));
            return sent(Math.max(60, Math.ceil((oldest + HOUR_MS - now.getTime()) / 1000)));
        }

        // "too soon" gets the normal reply too (a 429 here would only ever happen
        // for real accounts, which gives them away)
        const existing = await this.resetModel.findOne({ user: user._id }).lean();
        if (existing) {
            const waitMs = existing.sentAt.getTime() + RESET_RESEND_WAIT_MS - Date.now();
            if (waitMs > 0) return sent(Math.ceil(waitMs / 1000));
        }

        const code = crypto.randomInt(100000, 1000000).toString();
        await this.userModel.updateOne({ _id: user._id }, { $set: { resetSends: [...recentSends, now] } });
        await this.resetModel.updateOne(
            { user: user._id },
            { $set: { code: hash(code), expiresAt: new Date(now.getTime() + RESET_CODE_TTL_MS), sentAt: now, attempts: 0 } },
            { upsert: true },
        );

        // Send in the background so real accounts answer as fast as unknown ones.
        // If it fails, the code is dropped and they can ask again right away.
        const mail = codeEmail('reset', { name: user.name, code, minutes: RESET_CODE_TTL_MS / 60000 });
        this.emailService.sendEmail({
            toEmail: user.email,
            toName: user.name,
            subject: mail.subject,
            htmlContent: mail.html,
            textContent: mail.text,
        }).catch(async (err) => {
            console.error('Password reset email failed:', err);
            await this.resetModel.deleteOne({ user: user._id }).catch(() => {});
            await this.userModel.updateOne({ _id: user._id }, { $pop: { resetSends: 1 } }).catch(() => {});
        });

        return sent();
    }

    /** Checks the code; a wrong one uses up a try. Returns the user when it's right. */
    private async useCode(rawEmail: string, code: string) {
        const email = rawEmail.trim().toLowerCase();
        const user = await this.userModel.findOne({ email }).lean();
        if (!user) throw new BadRequestException(WRONG_OR_EXPIRED);

        const reset = await this.resetModel.findOne({ user: user._id }).lean();
        if (!reset || reset.expiresAt < new Date()) throw new BadRequestException(WRONG_OR_EXPIRED);
        if (reset.attempts >= RESET_MAX_TRIES) throw new BadRequestException(TOO_MANY);

        if (reset.code !== hash(code)) {
            const after = await this.resetModel.findOneAndUpdate(
                { _id: reset._id },
                { $inc: { attempts: 1 } },
                { new: true },
            ).lean();
            const left = RESET_MAX_TRIES - (after?.attempts ?? RESET_MAX_TRIES);
            if (left <= 0) {
                await this.resetModel.deleteOne({ _id: reset._id });
                throw new BadRequestException(TOO_MANY);
            }
            throw new BadRequestException(`That code isn't right. ${left} ${left === 1 ? 'try' : 'tries'} left.`);
        }
        return user;
    }

    async check(email: string, code: string) {
        await this.useCode(email, code);
        return { message: 'Code is right' };
    }

    async reset(email: string, code: string, password: string) {
        const user = await this.useCode(email, code);
        // Getting the code proves they own the email, so this also finishes sign-up verification.
        await this.userModel.updateOne({ _id: user._id }, { $set: { password: await hashPassword(password), isVerified: true } });
        await this.resetModel.deleteMany({ user: user._id });
        await this.verificationModel.deleteMany({ user: user._id });
        // A new password signs out every other session, in case someone else had one
        await this.authService.signOutEverywhere(String(user._id));
        const fresh = await this.userModel.findById(user._id).lean();
        return { message: 'Password changed', accessToken: this.authService.generateAccessToken(fresh) };
    }
}
