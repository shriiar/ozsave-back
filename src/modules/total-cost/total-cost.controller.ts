import { Body, Controller, Delete, Param, Put, UseGuards } from '@nestjs/common';
import { RolesGuard } from 'src/guards/roles.guard';
import { USER_ROLE } from '../users/user/users.constant';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';
import { TotalCostService } from './services/total-cost.service';
import { EditTotalCostDto } from './total-cost.validation';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';

@ApiTags('Total Cost')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('total-cost')
export class TotalCostController {

    constructor(
        private totalCostService: TotalCostService,
    ) { }

    @Put('edit/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditTotalCostDto })
    @ResponseMessage("Total cost updated successfully")
    async editSingleCost(
        @Body() body: EditTotalCostDto,
        @Param('costId', ValidateMongoId) costId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.totalCostService.editTotalCost(costId, body, user);
    }

    // Delete total cost
    @Delete('delete/:totalCostId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Total cost deleted successfully")
    async deleteSingleCost(
        @Param('totalCostId', ValidateMongoId) totalCostId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.totalCostService.deleteTotalCost(totalCostId, user);
    }
}
