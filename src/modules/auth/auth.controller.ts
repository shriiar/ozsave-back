import { ThrottleLogin } from 'src/common/throttle/throttle';
import { Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { AuthService } from './services/auth.service';
import { UserLoginDto, GoogleLoginDto, AppleLoginDto } from './auth.validation';
import { AUTH_SUCCESS_MESSAGES } from './auth.constant';

@ApiTags('Auth')
@Controller('auth')
export class AuthController {

	constructor(
		private authService: AuthService,
	) { }

	// Email and password sign-up is turned off: new accounts come from Google or Apple sign-in.
	// @Post('signUp')
	// @ThrottleSignUp()
	// @ApiBody({ type: UserSignUpDto })
	// @ResponseMessage(AUTH_SUCCESS_MESSAGES.REGISTER)
	// async register(
	// 	@Body() body: UserSignUpDto
	// ) {
	// 	return await this.authService.signUp(body);
	// }

	@Post('login')
	@ThrottleLogin()
	@ApiBody({ type: UserLoginDto })
	@ResponseMessage(AUTH_SUCCESS_MESSAGES.LOGIN)
	async login(
		@Body() body: UserLoginDto
	) {
		return await this.authService.login(body);
	}

	// Sign in or sign up with Google: the app sends the ID token Google gave it
	@Post('google')
	@HttpCode(200)
	@ThrottleLogin()
	@ApiBody({ type: GoogleLoginDto })
	@ResponseMessage(AUTH_SUCCESS_MESSAGES.LOGIN)
	async google(@Body() body: GoogleLoginDto) {
		return await this.authService.loginWithGoogle(body.idToken);
	}

	// Sign in or sign up with Apple: the app sends the identity token Apple gave it
	@Post('apple')
	@HttpCode(200)
	@ThrottleLogin()
	@ApiBody({ type: AppleLoginDto })
	@ResponseMessage(AUTH_SUCCESS_MESSAGES.LOGIN)
	async apple(@Body() body: AppleLoginDto) {
		return await this.authService.loginWithApple(body.identityToken, body.name);
	}

	// Signs this person out on every device, this one included
	@Post('sign-out-everywhere')
	@HttpCode(200)
	@UseGuards(JwtAuthGuard)
	@ResponseMessage('Signed out everywhere')
	async signOutEverywhere(@CurrentUser() user: { _id: string }) {
		await this.authService.signOutEverywhere(String(user._id));
		return { signedOut: true };
	}

}
