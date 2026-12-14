import { Injectable, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { AUTH_ERROR_CAUSE, AUTH_ERROR_MESSAGES } from '../auth.constant';
import { JwtService } from '@nestjs/jwt';
import { ConfigService } from '@nestjs/config';
import { OAuth2Client, TokenPayload } from 'google-auth-library';
import { createRemoteJWKSet, jwtVerify, JWTPayload } from 'jose';
import { EnvVariables } from 'src/common/config/envConsts';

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
		private readonly jwtService: JwtService,
	) { }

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

	// Google has already checked the email. The account is found by Google id, else joined by
	// email, else created.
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
		return this.userModel.findOneAndUpdate({ _id: existing._id }, { $set: { [provider]: providerId } }, { new: true });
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
