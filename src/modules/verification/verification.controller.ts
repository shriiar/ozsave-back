import { ThrottleCodeCheck, ThrottleEmailSend } from 'src/common/throttle/throttle';
import { Body, Controller, Post, Put, Res } from '@nestjs/common';
import { VerificationService } from './services/verification.service';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { checkResetCodeDto, forgotPasswordDto, resendVerificationDto, resetPasswordDto, verifyUserDto } from './verification.validation';
import { PasswordResetService } from './services/password-reset.service';

@ApiTags('Verification')
@Controller('verification')
export class VerificationController {

    constructor(
        private readonly verificationService: VerificationService,
        private readonly passwordResetService: PasswordResetService,
    ) { }

    @Post('resend')
    @ThrottleEmailSend()
    @ApiBody({ type: resendVerificationDto })
    @ResponseMessage("Verification code resent successfully")
    async resendVerification(
        @Body() body: resendVerificationDto,
    ) {
        return await this.verificationService.resendVerification(body.email)
    }

    @Put('verify')
    @ThrottleCodeCheck()
    @ApiBody({ type: verifyUserDto })
    @ResponseMessage("User verified successfully")
    async verifyUser(
        @Body() body: verifyUserDto,
    ) {
        return await this.verificationService.verifyUser(body.code, body.email)
    }

    // Forgot password: send a code, check it, then set the new password (signs you in)
    @Post('password/forgot')
    @ThrottleEmailSend()
    @ApiBody({ type: forgotPasswordDto })
    @ResponseMessage("Reset code sent")
    async forgotPassword(@Body() body: forgotPasswordDto) {
        return await this.passwordResetService.forgot(body.email)
    }

    @Put('password/check')
    @ThrottleCodeCheck()
    @ApiBody({ type: checkResetCodeDto })
    @ResponseMessage("Code is right")
    async checkResetCode(@Body() body: checkResetCodeDto) {
        return await this.passwordResetService.check(body.email, body.code)
    }

    @Put('password/reset')
    @ThrottleCodeCheck()
    @ApiBody({ type: resetPasswordDto })
    @ResponseMessage("Password changed")
    async resetPassword(@Body() body: resetPasswordDto) {
        return await this.passwordResetService.reset(body.email, body.code, body.password)
    }
}
