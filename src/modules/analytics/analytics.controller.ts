import { Controller, Get, Query, UseGuards } from '@nestjs/common';
import { AnalyticsService } from './services/analytics.service';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { RolesGuard } from 'src/guards/roles.guard';
import { ApiBearerAuth, ApiQuery, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { Types } from 'mongoose';
import { IUser } from '../users/user/users.interface';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';

@ApiTags('Analytics')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('analytics')
export class AnalyticsController {

    constructor(
        private readonly analyticsService: AnalyticsService,
    ) { }

    @Get('per-user')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: 'from', required: false })
    @ApiQuery({ name: 'to', required: false })
    async getCosts(
        @Query('from') from: Date,
        @Query('to') to: Date,
        @CurrentUser() user: IUser,
    ) {
        return await this.analyticsService.get7DaysAnalytics(from, to, user);
    }
}
