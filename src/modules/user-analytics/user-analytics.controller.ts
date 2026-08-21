import { Controller, DefaultValuePipe, Get, Query, UseGuards } from '@nestjs/common';
import { UserAnalyticsService } from './services/user-analytics.service';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { Types } from 'mongoose';
import { IUser } from '../users/user/users.interface';

type RangeKey = '7d' | '14d' | '30d';

@ApiTags('User Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class UserAnalyticsController {

    constructor(
        private readonly userAnalyticsService: UserAnalyticsService,
    ) { }

    @Get('period')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: 'anchor', required: false })
    @ApiQuery({ name: 'range', required: false, description: '7d | 14d | 30d' })
    @ApiQuery({ name: 'incomeSource', required: false, description: 'manual | import | estimate — filters the incomeByType breakdown only' })
    async getPeriodDashboard(
        @Query('anchor') anchor: string,
        @Query('range', new DefaultValuePipe('7d')) range: RangeKey,
        @Query('incomeSource') incomeSource: string,
        @CurrentUser() user: IUser,
    ) {
        return this.userAnalyticsService.getPeriodDashboard(user, range, anchor, incomeSource);
    }

    @Get('balances')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async getDashboardBalances(@CurrentUser() user: IUser) {
        return this.userAnalyticsService.getDashboardBalances(user);
    }
}
