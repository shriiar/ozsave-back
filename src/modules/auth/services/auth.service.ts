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

	async signUp(body: UserSignUpDto) {

		const session = await this.connection.startSession();
		let newUser;
		let code;

		try {
			session.startTransaction();

			const email = body.email.toLowerCase();

			const exists = await this.userModel.findOne({ email });
			if (exists) throw new UnauthorizedException("Email exists");

			const hashedPassword = await hashPassword(body.password);

			newUser = await this.createUser(email, body.name, hashedPassword, session);

			// save verification BEFORE email
			code = await this.verificationService.sendVerificationEmail(newUser, session);

			await session.commitTransaction();
		} catch (err) {
			await session.abortTransaction();
			throw err;
		} finally {
			session.endSession();
		}

		// AFTER COMMIT (safe)
		try {
			const mail = codeEmail('signup', { name: newUser.name, code, minutes: VERIFICATION_CODE_TTL_MS / 60000 });
			await this.emailService.sendEmail({
				toEmail: newUser.email,
				toName: newUser.name,
				subject: mail.subject,
				htmlContent: mail.html,
				textContent: mail.text,
				// no templateId
			  });
		} catch (emailErr) {
			console.error("Email failed after commit:", emailErr);

			// rollback manually to keep DB clean
			await this.verificationModel.deleteMany({ user: newUser._id });
			await this.userModel.deleteOne({ _id: newUser._id });

			throw new Error("VERIFICATION_EMAIL_FAILED");
		}

		return { message: "Signup successful. Verification email sent." };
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
