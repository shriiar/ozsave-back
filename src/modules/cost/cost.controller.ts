import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { CostService } from './services/cost.service';
import { Roles } from 'src/common/decorators/roles.decorator';
import { RolesGuard } from 'src/guards/roles.guard';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import { AddCostDto, EditCostDto } from './cost.validation';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { USER_ROLE } from 'src/modules/users/user/users.constant';
import { AddHouseDto } from 'src/modules/house/house.validation';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from 'src/modules/users/user/users.interface';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
import { Types } from 'mongoose';

@ApiTags('Cost')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('cost')
export class CostController {

    constructor(
        private readonly costService: CostService,
    ) { }

    @Get("costs")
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: "page", required: false })
    @ApiQuery({ name: "limit", required: false })
    @ApiQuery({ name: "cursor", required: false, description: "Base64 cursor token for infinite scroll" })
    @ApiQuery({ name: "paidBy", required: false })
    @ApiQuery({ name: "isOnlyUserCost", required: false })
    @ApiQuery({ name: "category", required: false, description: "Filter by CostCategory (e.g. groceries, rent, transport, private_transport, education...). Use \"all\" to clear the filter in cursor mode." })
    @ApiQuery({ name: "from", required: false })
    @ApiQuery({ name: "to", required: false })
    @ApiQuery({ name: "sortBy", required: false })
    @ApiQuery({ name: "sortOrder", required: false })
    async getCosts(
      @Query("page") pageRaw: string,
      @Query("limit") limitRaw: string,
      @Query("cursor") cursor: string,

      @Query("paidBy") paidBy: string | Types.ObjectId,
      @Query("isOnlyUserCost") isOnlyUserCostRaw: string,
      @Query("category") category: string,
      @Query("from") from: string,
      @Query("to") to: string,

      @Query("sortBy") sortBy: string,
      @Query("sortOrder") sortOrderRaw: string,

      @CurrentUser() user: IUser
    ) {
      const page = pageRaw ? Number(pageRaw) : 1;
      const limit = limitRaw ? Number(limitRaw) : 10;

      const isOnlyUserCost = isOnlyUserCostRaw === "true" || isOnlyUserCostRaw === "1";
      const sortOrder = sortOrderRaw ? Number(sortOrderRaw) : -1;

      const filter = {
        cursor,
        paidBy,
        isOnlyUserCost,
        category,
        from,
        to,
        sortBy,
        sortOrder,
      };
    
      // ✅ IMPORTANT: cursor can be "" sometimes; normalize it
      const cursorClean = typeof cursor === "string" ? cursor.trim() : "";
    
      // ✅ cursor mode when:
      // - cursor exists (next pages), OR
      // - page is NOT provided (mobile first page)
      const isCursorMode = !!cursorClean || !pageRaw;
    
      if (isCursorMode) {
        // ✅ PASS cursor into service
        return await this.costService.getCostsCursor(limit, filter, user, cursorClean || undefined);
      }
    
      // web page/limit
      return await this.costService.getCosts(page, limit, filter, user);
    }

    
    @Get('cost/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Cost details fetched successfully")
    async getSingleCost(
        @Param('costId', ValidateMongoId) costId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.costService.getSingleCost(costId, user);
    }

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

    @Put('edit/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditCostDto })
    @ResponseMessage("House cost updated successfully")
    async editHouseCost(
        @Param('costId', ValidateMongoId) costId: string,
        @Body() body: EditCostDto,
        @CurrentUser() user: IUser
    ) {
        return await this.costService.editCost(costId, body, user);
    }

    // delete
    @Delete('delete/:costId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Cost deleted successfully")
    async deleteHouseCost(
        @Param('costId', ValidateMongoId) costId: string,
        @CurrentUser() user: IUser
    ) {
        return await this.costService.deleteCost(costId, user);
    }
}
