import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { AUTH_ERROR_CAUSE, AUTH_ERROR_MESSAGES, AUTH_SUCCESS_MESSAGES } from '../auth.constant';
import { comparePassword, hashPassword } from 'src/utils/bcrypt.utils';
import { JwtService } from '@nestjs/jwt';
import { IFullUser, IUser } from 'src/modules/users/user/users.interface';
import { UserLoginDto, UserSignUpDto } from '../auth.validation';
import { VerificationService } from 'src/modules/verification/services/verification.service';
import { EmailService } from 'src/modules/email/services/email.service';
import envConfig from 'src/common/config/envConfig';
import { Verification } from 'src/modules/verification/verification.model';
import { codeEmail } from 'src/modules/email/templates/code-email';
import { CODE_TTL_MS as VERIFICATION_CODE_TTL_MS } from 'src/modules/verification/services/verification.service';

// Checked against when the email has no account, so a wrong email takes as long
// as a wrong password and the two can't be told apart by timing.
const DUMMY_HASH = hashPassword('no-account-uses-this-password');

@Injectable()
export class AuthService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		@InjectModel(Verification.name) private readonly verificationModel: Model<Verification>,
		private readonly jwtService: JwtService,
		private readonly verificationService: VerificationService,
		private readonly emailService: EmailService,
		@InjectConnection() private readonly connection: mongoose.Connection,
	) { }

	// Sign-up never says whether the email is taken: new or not, the reply is the same and
	// takes the same work (look the email up, hash the password); everything else happens
	// after the reply. A new email gets an account and a code. An unverified account gets a
	// fresh code (same limits as "Resend code"). A verified account's owner gets an email
	// saying someone tried to sign up with it (at most once an hour).
	async signUp(body: UserSignUpDto) {
		const email = body.email.toLowerCase();
		const existing = await this.userModel.findOne({ email }).select('+signupNoticeAt').lean();
		const hashedPassword = await hashPassword(body.password);

		const work = existing
			? this.onSignupForTakenEmail(existing)
			: this.createAccount(email, body.name, hashedPassword);
		work.catch((err) => console.error('Sign-up follow-up failed:', err?.message ?? err));

		return { message: "Signup successful. Verification email sent." };
	}

	private async createAccount(email: string, name: string, hashedPassword: string) {
		const session = await this.connection.startSession();
		let newUser;
		let code;
		try {
			session.startTransaction();
			newUser = await this.createUser(email, name, hashedPassword, session);
			code = await this.verificationService.sendVerificationEmail(newUser, session);
			await session.commitTransaction();
		} catch (err) {
			await session.abortTransaction();
			if (err?.code === 11000) return; // the same email signed up twice at once: one account is enough
			throw err;
		} finally {
			session.endSession();
		}
		// If this fails the account stays unverified, and "Resend code" sends another
		const mail = codeEmail('signup', { name: newUser.name, code, minutes: VERIFICATION_CODE_TTL_MS / 60000 });
		await this.emailService.sendEmail({
			toEmail: newUser.email,
			toName: newUser.name,
			subject: mail.subject,
			htmlContent: mail.html,
			textContent: mail.text,
		});
	}

	private async onSignupForTakenEmail(user: any) {
		if (!user.isVerified) {
			// they probably never finished signing up: send a new code (its own limits apply)
			await this.verificationService.resendVerification(user.email);
			return;
		}
		const last = user.signupNoticeAt ? new Date(user.signupNoticeAt).getTime() : 0;
		if (Date.now() - last < 60 * 60 * 1000) return;
		await this.userModel.updateOne({ _id: user._id }, { $set: { signupNoticeAt: new Date() } });
		const mail = codeEmail('exists', { name: user.name });
		await this.emailService.sendEmail({
			toEmail: user.email,
			toName: user.name,
			subject: mail.subject,
			htmlContent: mail.html,
			textContent: mail.text,
		});
	}

	async login(body: UserLoginDto): Promise<{ accessToken: string }> {
		const email = body.email?.toLowerCase();

		// Unknown email and wrong password give the same answer, so nobody can
		// use the login screen to find out who has an account.
		const user = await this.userModel.findOne({ email });
		const isPasswordMatched = await comparePassword(String(body.password ?? ''), user?.password ?? await DUMMY_HASH);
		if (!user || !isPasswordMatched) {
			throw new UnauthorizedException({
				message: AUTH_ERROR_MESSAGES.LOGIN.INVALID_CREDENTIALS,
				cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS,
			});
		}

		// only someone with the right password learns the account isn't verified yet
		if (!user.isVerified) {
			throw new UnauthorizedException({
				message: AUTH_ERROR_MESSAGES.LOGIN.USER_NOT_VERIFIED,
				cause: AUTH_ERROR_CAUSE.USER_NOT_VERIFIED,
			});
		}

		// if (user.isDeleted) {
		// 	throw new UnauthorizedException({
		// 		message: AUTH_ERROR_MESSAGES.LOGIN.USER_DELETED,
		// 		cause: AUTH_ERROR_CAUSE.USER_DELETED,
		// 	});
		// }
		// if (user.isBlocked) {
		// 	throw new UnauthorizedException({
		// 		message: AUTH_ERROR_MESSAGES.LOGIN.USER_BLOCKED,
		// 		cause: AUTH_ERROR_CAUSE.USER_BLOCKED,
		// 	});
		// }		

		const accessToken = this.generateAccessToken(user);
		const userData: Partial<IFullUser> = {
			_id: user._id,
			name: user.name,
			email: user.email,
			role: user.role,
			imageUrl: user?.imageUrl,
			createdAt: user.createdAt,
			updatedAt: user.updatedAt,
		}
		return { accessToken };
	}

	private async createUser(email: string, name: string, password: string, session: ClientSession) {
		const newUser = new this.userModel({
			email,
			name,
			password,
			role: 'user',
		});

		await newUser.save({ session }); // important: inside transaction
		return newUser;
	}

	generateAccessToken(user: Partial<User>): string {
		return this.jwtService.sign({
			_id: user._id,
			name: user.name,
			email: user.email,
			role: user.role,
			imageUrl: user?.imageUrl,
			tv: user.tokenVersion ?? 0,
		});
	}

	/** Ends every session this person has: all their tokens stop working and their phones stop getting pushes. */
	async signOutEverywhere(userId: string) {
		await this.userModel.updateOne({ _id: userId }, { $inc: { tokenVersion: 1 }, $set: { pushTokens: [] } });
	}
}
