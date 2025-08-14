import { Controller, Get, UseGuards } from '@nestjs/common';
import { BalanceService } from './services/balance.service';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { Roles } from 'src/common/decorators/roles.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';

@ApiTags('Balance')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('balance')
export class BalanceController {

    constructor(
        private readonly balanceService: BalanceService,
    ) { }

    // get settlements for a house
    @Get('settlements')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Cost details fetched successfully")
    async getSettlements(
        @CurrentUser() user: IUser,
    ) {
        return await this.balanceService.computeMinimalSettlementsForHouse(user.house);
    }
}
