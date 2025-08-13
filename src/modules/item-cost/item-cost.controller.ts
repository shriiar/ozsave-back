import { Body, Controller, Delete, Get, Param, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { ItemCostService } from './services/item-cost.service';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';
import { EditSingleCostItemDto } from './item-cost.validation';

@ApiTags('Item Cost')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('item-cost')
export class ItemCostController {

    constructor(
        private readonly itemCostService: ItemCostService,
    ) { }

    // get single cost items
    @Get('single-cost-items/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Single cost items retrieved successfully")
    async getSingleCostItems(
        @Param('costId', ValidateMongoId) costId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.itemCostService.getSingleCostItems(costId, user);
    }

    @Put('edit-single-cost-item/:itemId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditSingleCostItemDto })
    @ResponseMessage("Item for single cost updated successfully")
    async editSingleCost(
        @Body() body: EditSingleCostItemDto,
        @Param('itemId', ValidateMongoId) itemId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.itemCostService.editSingleCostItem(itemId, body, user);
    }

    @Delete('delete-single-cost-item/:itemId/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Item deleted successfully")
    async deleteCost(
        @Param('itemId', ValidateMongoId) itemId: string,
        @Param('costId', ValidateMongoId) costId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.itemCostService.deleteSingleCostItem(itemId, costId, user);
    }
}
