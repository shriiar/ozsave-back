import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { ClientSession, Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { AUTH_ERROR_CAUSE, AUTH_ERROR_MESSAGES, AUTH_SUCCESS_MESSAGES } from '../auth.constant';
import { comparePassword, hashPassword } from 'src/utils/bcrypt.utils';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { EnvVariables } from 'src/common/config/envConsts';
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

// Apple's public keys for its sign-in tokens; jose fetches and caches them, and refetches when Apple rotates
const APPLE_ISSUER = 'https://appleid.apple.com';
const APPLE_KEYS = createRemoteJWKSet(new URL('https://appleid.apple.com/auth/keys'));
const DEFAULT_APPLE_BUNDLE_IDS = ['com.shriiar.ozsave'];

type SignInProvider = 'googleId' | 'appleId';

@Injectable()
export class AuthService {

	private readonly googleClient = new OAuth2Client();

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		private readonly config: ConfigService,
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

	/** The client IDs (web, iOS, Android) a Google token may be made for */
	private googleClientIds(): string[] {
		return String(this.config.get(EnvVariables.GOOGLE_CLIENT_IDS) ?? '')
			.split(',').map((s) => s.trim()).filter(Boolean);
	}

	/** Checks the token with Google: signature, expiry, issuer, and that it was made for our app */
	async verifyGoogleIdToken(idToken: string): Promise<TokenPayload | null> {
		const audience = this.googleClientIds();
		if (!audience.length) {
			console.error('Google sign-in is not set up: GOOGLE_CLIENT_IDS is empty');
			return null;
		}
		try {
			const ticket = await this.googleClient.verifyIdToken({ idToken, audience });
			return ticket.getPayload() ?? null;
		} catch {
			return null;
		}
	}

	// Google has already checked the email, so there's no code to send. The account is found
	// by Google id, else joined by email, else created.
	async loginWithGoogle(idToken: string): Promise<{ accessToken: string }> {
		const payload = await this.verifyGoogleIdToken(idToken);
		if (!payload?.sub || !payload.email) {
			throw new UnauthorizedException({ message: AUTH_ERROR_MESSAGES.LOGIN.GOOGLE_FAILED, cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS });
		}
		if (payload.email_verified !== true) {
			throw new UnauthorizedException({ message: AUTH_ERROR_MESSAGES.LOGIN.GOOGLE_EMAIL_UNVERIFIED, cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS });
		}
		const googleId = String(payload.sub);
		const email = payload.email.toLowerCase();

		let user = await this.userModel.findOne({ googleId });
		if (!user) user = await this.linkByEmail(email, 'googleId', googleId);
		if (!user) {
			try {
				user = await this.userModel.create({
					email,
					name: this.googleName(payload, email),
					googleId,
					isVerified: true,
					role: 'user',
				});
			} catch (err) {
				// the same person tapped twice: the other request made the account
				if (err?.code !== 11000) throw err;
				user = (await this.userModel.findOne({ googleId })) ?? (await this.linkByEmail(email, 'googleId', googleId));
				if (!user) throw err;
			}
		}
		return { accessToken: this.generateAccessToken(user) };
	}

	/** An account with this email gets this Google or Apple id; null when there's no such account */
	private async linkByEmail(email: string, provider: SignInProvider, providerId: string) {
		const existing = await this.userModel.findOne({ email }).select(`+${provider}`);
		if (!existing) return null;
		if (existing[provider] && existing[provider] !== providerId) {
			const message = provider === 'googleId'
				? AUTH_ERROR_MESSAGES.LOGIN.GOOGLE_OTHER_ACCOUNT
				: AUTH_ERROR_MESSAGES.LOGIN.APPLE_OTHER_ACCOUNT;
			throw new UnauthorizedException({ message, cause: AUTH_ERROR_CAUSE.NOT_ALLOWED });
		}
		const update: any = { $set: { [provider]: providerId, isVerified: true } };
		if (!existing.isVerified) {
			// Never verified, so whoever set that password never proved they own this email:
			// drop it and end any session it made, so the account is the email owner's alone.
			update.$unset = { password: 1 };
			update.$inc = { tokenVersion: 1 };
			update.$set.pushTokens = [];
		}
		return this.userModel.findOneAndUpdate({ _id: existing._id }, update, { new: true });
	}

	/** Google's name for them; names need 3+ characters, so fall back to the email's first part */
	private googleName(payload: TokenPayload, email: string) {
		const name = String(payload.name || payload.given_name || '').trim().slice(0, 60);
		if (name.length >= 3) return name;
		const local = email.split('@')[0];
		return local.length >= 3 ? local.slice(0, 60) : `${local}-user`;
	}

	private appleBundleIds(): string[] {
		const ids = String(this.config.get(EnvVariables.APPLE_BUNDLE_IDS) ?? '')
			.split(',').map((s) => s.trim()).filter(Boolean);
		return ids.length ? ids : DEFAULT_APPLE_BUNDLE_IDS;
	}

	/** Checks the token with Apple's keys: signature, expiry, issuer, and that it was made for our app */
	async verifyAppleIdentityToken(identityToken: string): Promise<JWTPayload | null> {
		try {
			const { payload } = await jwtVerify(identityToken, APPLE_KEYS, {
				issuer: APPLE_ISSUER,
				audience: this.appleBundleIds(),
				algorithms: ['RS256'],
			});
			return payload;
		} catch {
			return null;
		}
	}

	// Same as Google: found by Apple id, else joined by email, else created. Apple can hide the
	// real email behind a relay address; that address is still a working, verified email.
	async loginWithApple(identityToken: string, name?: string): Promise<{ accessToken: string }> {
		const payload = await this.verifyAppleIdentityToken(identityToken);
		if (!payload?.sub) {
			throw new UnauthorizedException({ message: AUTH_ERROR_MESSAGES.LOGIN.APPLE_FAILED, cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS });
		}
		const appleId = String(payload.sub);

		let user = await this.userModel.findOne({ appleId });
		if (user) return { accessToken: this.generateAccessToken(user) };

		// Apple marks the email verified as true or "true"; without one we can't join or create
		const rawEmail = typeof payload.email === 'string' ? payload.email.trim().toLowerCase() : '';
		const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
		if (!rawEmail || !emailVerified) {
			throw new UnauthorizedException({ message: AUTH_ERROR_MESSAGES.LOGIN.APPLE_FAILED, cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS });
		}
		const isPrivate = payload.is_private_email === true || payload.is_private_email === 'true';

		user = await this.linkByEmail(rawEmail, 'appleId', appleId);
		if (!user) {
			try {
				user = await this.userModel.create({
					email: rawEmail,
					name: this.appleName(name, rawEmail, isPrivate),
					appleId,
					isVerified: true,
					role: 'user',
				});
			} catch (err) {
				if (err?.code !== 11000) throw err;
				user = (await this.userModel.findOne({ appleId })) ?? (await this.linkByEmail(rawEmail, 'appleId', appleId));
				if (!user) throw err;
			}
		}
		return { accessToken: this.generateAccessToken(user) };
	}

	/** The name Apple gave the app; a hidden-email address's first part is random, so don't use it */
	private appleName(name: string | undefined, email: string, isPrivate: boolean) {
		const given = String(name ?? '').replace(/\s+/g, ' ').trim().slice(0, 60);
		if (given.length >= 3) return given;
		if (isPrivate) return 'OzSave user';
		const local = email.split('@')[0];
		return local.length >= 3 ? local.slice(0, 60) : `${local}-user`;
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
