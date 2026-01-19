import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { UserAnalyticsService } from './services/user-analytics.service';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { Types } from 'mongoose';
import { IUser } from '../users/user/users.interface';

@ApiTags('User Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('dashboard')
export class UserAnalyticsController {

    constructor(
        private readonly userAnalyticsService: UserAnalyticsService,
    ) { }

    @Get('weekly')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({
        name: 'anchor',
        required: false,
        description: 'Anchor day YYYY-MM-DD. Defaults to today.',
        example: '2026-01-19',
    })
    async getWeeklyDashboard(
        @Query('anchor') anchor: string,
        @CurrentUser() user: IUser,
    ) {
        return this.userAnalyticsService.getWeeklyDashboard(user, anchor);
    }

    @Get('balances')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async getDashboardBalances(@CurrentUser() user: IUser) {
      return this.userAnalyticsService.getDashboardBalances(user);
    }
}
