import { Body, Controller, Post, Put, Res } from '@nestjs/common';
import { VerificationService } from './services/verification.service';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { resendVerificationDto, verifyUserDto } from './verification.validation';

@ApiTags('Verification')
@Controller('verification')
export class VerificationController {

    constructor(
        private readonly verificationService: VerificationService,
    ) { }

    @Post('resend')
    @ApiBody({ type: resendVerificationDto })
    @ResponseMessage("Verification code resent successfully")
    async resendVerification(
        @Body() body: resendVerificationDto,
    ) {
        return await this.verificationService.resendVerification(body.email)
    }

    @Put('verify')
    @ApiBody({ type: verifyUserDto })
    @ResponseMessage("User verified successfully")
    async verifyUser(
        @Body() body: verifyUserDto,
    ) {
        return await this.verificationService.verifyUser(body.code, body.email)
    }
}
