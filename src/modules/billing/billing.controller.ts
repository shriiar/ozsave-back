import {
    Body,
    Controller,
    Delete,
    Get,
    Param,
    Post,
    Put,
    Query,
    UseGuards,
  } from '@nestjs/common';
  import { ApiBearerAuth, ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
  import { Types } from 'mongoose';
  
  import { BillingService } from './services/billing.service';
  import { AddBillingDto, EditBillingDto, BillingFrequency } from './billing.validation';
  
  import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
  import { RolesGuard } from 'src/guards/roles.guard';
  import { Roles } from 'src/common/decorators/roles.decorator';
  import { USER_ROLE } from 'src/modules/users/user/users.constant';
  import { CurrentUser } from 'src/common/decorators/user.decorator';
  import { IUser } from 'src/modules/users/user/users.interface';
  import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
  import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
  
  @ApiTags('Billing')
  @ApiBearerAuth()
  @UseGuards(JwtAuthGuard)
  @Controller('billing')
  export class BillingController {
    constructor(private readonly billingService: BillingService) {}
  
    @Get("billings")
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: "page", required: false })
    @ApiQuery({ name: "limit", required: false })
    @ApiQuery({ name: "cursor", required: false, description: "Base64 cursor token for infinite scroll" })
    @ApiQuery({ name: "frequency", required: false, enum: BillingFrequency })
    @ApiQuery({ name: "paidBy", required: false })
    @ApiQuery({ name: "isActive", required: false })
    @ApiQuery({ name: "from", required: false })
    @ApiQuery({ name: "to", required: false })
    @ApiQuery({ name: "sortBy", required: false })
    @ApiQuery({ name: "sortOrder", required: false })
    async getBillings(
      @Query("page") pageRaw: string,
      @Query("limit") limitRaw: string,
      @Query("cursor") cursor: string,
    
      @Query("frequency") frequency: BillingFrequency,
      @Query("paidBy") paidBy: string | Types.ObjectId,
      @Query("isActive") isActiveRaw: string,
      @Query("from") from: string,
      @Query("to") to: string,
    
      @Query("sortBy") sortBy: string,
      @Query("sortOrder") sortOrderRaw: string,
    
      @CurrentUser() user: IUser
    ) {
      const page = pageRaw ? Number(pageRaw) : 1;
      const limit = limitRaw ? Number(limitRaw) : 10;
    
      const isActive = isActiveRaw === "true" || isActiveRaw === "1";
      const sortOrder = sortOrderRaw ? Number(sortOrderRaw) : -1;
    
      const filter = {
        frequency,
        paidBy,
        isActive,
        from,
        to,
        sortBy,
        sortOrder,
      };
    
      const cursorClean = typeof cursor === "string" ? cursor.trim() : "";
    
      const isCursorMode = !!cursorClean || !pageRaw;
    
      if (isCursorMode) {
        return await this.billingService.getBillingsCursor(
          limit,
          filter,
          user,
          cursorClean || undefined
        );
      }
    
      return await this.billingService.getBillings(page, limit, filter, user);
    }
  
    /**
     * GET /billing/billing/:billingId
     * Full single billing (for edit view etc).
     */
    @Get('billing/:billingId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Billing details fetched successfully')
    async getSingleBilling(
      @Param('billingId', ValidateMongoId) billingId: string,
      @CurrentUser() user: IUser,
    ) {
      return this.billingService.getSingleBilling(billingId, user);
    }
  
    /**
     * POST /billing/add
     * Create a new recurring billing entry.
     */
    @Post('add')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddBillingDto })
    @ResponseMessage('Billing created successfully')
    async addBilling(
      @Body() body: AddBillingDto,
      @CurrentUser() user: IUser,
    ) {
      return this.billingService.addBilling(body, user);
    }
  
    // /**
    //  * PUT /billing/edit/:billingId
    //  * Edit billing meta (amount, frequency, dates, sharedBy, etc).
    //  */
    @Put('edit/:billingId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditBillingDto })
    @ResponseMessage('Billing updated successfully')
    async editBilling(
      @Param('billingId', ValidateMongoId) billingId: string,
      @Body() body: EditBillingDto,
      @CurrentUser() user: IUser,
    ) {
      return this.billingService.editBilling(billingId, body, user);
    }
  
    // /**
    //  * DELETE /billing/delete/:billingId
    //  * Hard delete the billing entry (cron will no longer process it).
    //  */
    @Delete('delete/:billingId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Billing deleted successfully')
    async deleteBilling(
      @Param('billingId', ValidateMongoId) billingId: string,
      @CurrentUser() user: IUser,
    ) {
      return this.billingService.deleteBilling(billingId, user);
    }
  }