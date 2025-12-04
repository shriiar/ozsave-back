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

//     @Post('send')
//     @ApiBody({ type: Object })
//     @ResponseMessage("Email sent successfully")
//     async addSingleCost(
//         @Body() body: any,
//     ) {
//         return await this.emailService.sendEmail({
//             toEmail: 'subaitashirin8328@gmail.com',
//             toName: 'Shiblunii',
//             subject: 'Intimacy korbi?',
//             htmlContent: '<h1>Hello Subaita</h1><p>Intimacy korbi chanky??</p>'
//         });
//     }
}
