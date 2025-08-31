import { Injectable, NotFoundException, UnauthorizedException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User } from 'src/modules/users/user/users.model';
import { AUTH_ERROR_CAUSE, AUTH_ERROR_MESSAGES } from '../auth.constant';
import { comparePassword, hashPassword } from 'src/utils/bcrypt.utils';
import { JwtService } from '@nestjs/jwt';
import { IFullUser, IUser } from 'src/modules/users/user/users.interface';
import { UserLoginDto, UserSignUpDto } from '../auth.validation';

@Injectable()
export class AuthService {

	constructor(
		@InjectModel(User.name) private readonly userModel: Model<User>,
		private readonly jwtService: JwtService,
	) { }

	async signUp(body: UserSignUpDto): Promise<{ accessToken: string }> {
		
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

		const accessToken = this.generateAccessToken(newUser);
		return { accessToken };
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

	private generateAccessToken(user: Partial<User>): string {
		return this.jwtService.sign({
			_id: user._id,
			name: user.name,
			email: user.email,
			role: user.role,
			imageUrl: user?.imageUrl,
		});
	}
}
