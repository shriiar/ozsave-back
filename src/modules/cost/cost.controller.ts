import { Body, Controller, Post, UseGuards } from '@nestjs/common';
import { CostService } from './services/cost.service';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/guards/roles.guard';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { AddCostDto } from './cost.validation';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { USER_ROLE } from 'src/modules/users/user/users.constant';
import { AddHouseDto } from 'src/modules/house/house.validation';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from 'src/modules/users/user/users.interface';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';

@ApiTags('Cost')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('cost')
export class CostController {

    constructor(
        private readonly costService: CostService,
    ) { }

    @Post('add')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddCostDto })
    @ResponseMessage("Cost added successfully")
    async addSingleCost(
        @Body() body: AddCostDto,
        @CurrentUser() user: IUser
    ) {
        return await this.costService.addCost(body, user);
    }

}
