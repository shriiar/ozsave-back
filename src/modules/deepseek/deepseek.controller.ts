import { ThrottleAi } from 'src/common/throttle/throttle';
import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from 'src/modules/users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from 'src/modules/users/user/users.interface';
import { DeepseekReceiptService } from './services/deepseek-receipt.service';
import { ParseReceiptDto } from './deepseek.validation';

@ApiTags('Deepseek')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('deepseek')
export class DeepseekController {

    constructor(
        private readonly deepseekReceiptService: DeepseekReceiptService,
    ) { }

    @Post("receipt/parse")
    @ThrottleAi()
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: ParseReceiptDto })
    @ResponseMessage('Receipt parsed successfully')
    async parseReceipt(
        @Body() body: ParseReceiptDto,
        @CurrentUser() user: IUser
    ) {
        return await this.deepseekReceiptService.parseReceipt(body.lines, String(user._id));
    }
}
