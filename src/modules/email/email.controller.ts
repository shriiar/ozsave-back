import { Body, Controller, Post } from '@nestjs/common';
import { EmailService } from './services/email.service';
import { ApiBody, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';

@ApiTags('Email')
@Controller('email')
export class EmailController {

    constructor(
        private readonly emailService: EmailService,
    ) { }

    @Post('send')
    @ApiBody({ type: Object })
    @ResponseMessage("Email sent successfully")
    async addSingleCost(
        @Body() body: any,
    ) {
        return await this.emailService.sendEmail({
            toEmail: 'fahimshriiar@gmail.com',
            toName: 'Fahim',
            subject: 'Test from OzSave',
            htmlContent: '<h1>Hello Fahim</h1><p>This is a test email from OzSave.</p>'
        });
    }
}
