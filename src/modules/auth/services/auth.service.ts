import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectConnection, InjectModel } from '@nestjs/mongoose';
import mongoose, { Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { AUTH_ERROR_CAUSE, AUTH_ERROR_MESSAGES, AUTH_SUCCESS_MESSAGES } from '../auth.constant';
import { comparePassword, hashPassword } from 'src/utils/bcrypt.utils';
import { JwtService } from '@nestjs/jwt';
import { IFullUser, IUser } from 'src/modules/users/user/users.interface';
import { UserLoginDto, UserSignUpDto } from '../auth.validation';
import { VerificationService } from 'src/modules/verification/services/verification.service';

@Injectable()
export class AuthService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		private readonly jwtService: JwtService,
		private readonly verificationService: VerificationService,
		@InjectConnection() private readonly connection: mongoose.Connection,
	) { }

	async signUp(body: UserSignUpDto) {

		// Start a session
		const session = await this.connection.startSession();
		try {
			// start transaction
			session.startTransaction();

			const email = body.email?.toLowerCase();

			const existingUser = await this.userModel.find({ email });
			if (existingUser.length) {
				throw new UnauthorizedException({
					message: AUTH_ERROR_MESSAGES.SIGNUP.EMAIL_ALREADY_EXISTS,
					cause: AUTH_ERROR_CAUSE.EMAIL_ALREADY_EXISTS,
				});
			}

			const hashedPassword = await hashPassword(body.password);
			const newUser = await this.createUser(email, body.name, hashedPassword);

			await this.verificationService.sendVerificationEmail(newUser, session);

			// Commit the transaction
			await session.commitTransaction();
			session.endSession();

			return {
				message: AUTH_SUCCESS_MESSAGES.REGISTER,
			}
		}
		catch (error) {
			// Abort the transaction in case of an error
			await session.abortTransaction();
			session.endSession();
			throw error;
		}
	}

	async login(body: UserLoginDto): Promise<{ accessToken: string }> {
		const email = body.email?.toLowerCase();

		const user = await this.userModel.findOne({ email });
		if (!user) {
			throw new NotFoundException({
				message: AUTH_ERROR_MESSAGES.LOGIN.USER_NOT_FOUND,
				cause: AUTH_ERROR_CAUSE.USER_NOT_FOUND,
			});
		}

		// is user verified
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

		const isPasswordMatched = await comparePassword(body.password, user.password);
		if (!isPasswordMatched) {
			throw new UnauthorizedException({
				message: AUTH_ERROR_MESSAGES.LOGIN.INVALID_CREDENTIALS,
				cause: AUTH_ERROR_CAUSE.INVALID_CREDENTIALS,
			});
		}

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
		console.log(accessToken, userData);
		return { accessToken };
	}

	private async createUser(email: string, name: string, password: string) {
		const newUser = await this.userModel.create({
			email,
			name,
			password,
			role: 'user',
		});
		return newUser;
	}

	generateAccessToken(user: Partial<User>): string {
		return this.jwtService.sign({
			_id: user._id,
			name: user.name,
			email: user.email,
			role: user.role,
			imageUrl: user?.imageUrl,
		});
	}
}
