import { ThrottleAi } from 'src/common/throttle/throttle';
import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { GemeniService } from './services/gemeni.service';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';

@ApiTags('Gemeni')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('gemeni')
export class GemeniController {

    constructor(
        private readonly gemeniService: GemeniService,
    ) { }

    @Get('summary')
    @ThrottleAi()
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Financial insights generated successfully')
    async getSummary(
        @CurrentUser() user: IUser
    ) {
        return await this.gemeniService.generateSummaryFromData({
            userId: String(user._id),
            houseId: user.house ? String(user.house) : null,
        });
    }
}
