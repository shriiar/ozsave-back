import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { IUser } from '../users/user/users.interface';
import { BankingService } from './services/banking.service';
import { CurrentUser } from 'src/common/decorators/user.decorator';

class ConnectBankDto {
    institutionId: string; // basiq institution id for CommBank (from basiq institutions list)
    redirectUrl?: string;  // optional if you want basiq to redirect back to your frontend
}

@ApiTags('Banking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(USER_ROLE.user, USER_ROLE.admin)
@Controller('banking')
export class BankingController {
    constructor(private readonly bankingService: BankingService) { }


    @Get('connect')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Consent URL generated')
    async connect(
      @CurrentUser() user: IUser
    ) {
      return await this.bankingService.connectCommBank(user);
    }

    // @Get('status')
    // @ResponseMessage('Banking status')
    // async status(@GetUser() user: IUser) {
    //     return this.bankingService.getBankingStatus(user);
    // }

    // @Get('dev/basiq-token')
    // @ResponseMessage('Basiq access token fetched successfully (dev only)')
    // async devToken() {
    //     const token = await this.bankingService.getBasiqAccessToken();
    //     return {
    //         access_token_preview: token.slice(0, 20) + '...',
    //     };
    // }
}