import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { SingleCostService } from './services/single-cost.service';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { AddSingleCostDto, EditSingleCostDto } from './single-cost.validation';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from 'src/modules/users/user/users.interface';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';

@ApiTags('SIngle Cost')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('single-cost')
export class SingleCostController {

    constructor(
        private readonly singleCostService: SingleCostService,
    ) { }

    @Get('single-costs')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: 'from', required: false })
    @ApiQuery({ name: 'to', required: false })
    @ApiQuery({ name: 'sortBy', required: false })
    @ApiQuery({ name: 'sortOrder', required: false })
    async getSingleCost(
        @Query('page') pageNumber: number,
        @Query('limit') rowsPerPage: number,
        @Query('from') from: Date,
        @Query('to') to: Date,
        @Query('sortBy') sortBy: string,
        @Query('sortOrder') sortOrder: number,
        @CurrentUser() user: IUser,
    ) {
        let filter = {
            from, to, sortBy, sortOrder
        }
        return await this.singleCostService.getSingleCost(pageNumber, rowsPerPage, filter, user);
    }

    @Post('add')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddSingleCostDto })
    @ResponseMessage("Single cost added successfully")
    async addSingleCost(
        @Body() body: AddSingleCostDto,
        @CurrentUser() user: IUser
    ) {
        return await this.singleCostService.addSingleCost(body, user);
    }

    // edit single cost
    @Put('edit/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditSingleCostDto })
    @ResponseMessage("Single cost edited successfully")
    async editSingleCost(
        @Body() body: EditSingleCostDto,
        @CurrentUser() user: IUser,
        @Param('costId', ValidateMongoId) costId: string
    ) {
        return await this.singleCostService.editSingleCost(costId, body, user);
    }

    @Delete('delete/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Single cost deleted successfully")
    async deleteSingleCost(
        @CurrentUser() user: IUser,
        @Param('id', ValidateMongoId) id: string
    ) {
        return await this.singleCostService.deleteSingleCost(id, user);
    }
}

