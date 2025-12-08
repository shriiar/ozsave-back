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
  
    /**
     * GET /billing/billings
     * Paginated list of recurring billings for the current user's house.
     *
     * Mirrors CostController.getCosts but for Billing.
     */
    @Get('billings')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: 'frequency', required: false, enum: BillingFrequency })
    @ApiQuery({ name: 'paidBy', required: false })
    @ApiQuery({ name: 'isActive', required: false })
    @ApiQuery({ name: 'from', required: false, description: 'Start date (YYYY-MM-DD)' })
    @ApiQuery({ name: 'to', required: false, description: 'End date (YYYY-MM-DD)' })
    @ApiQuery({ name: 'sortBy', required: false })
    @ApiQuery({ name: 'sortOrder', required: false })
    async getBillings(
      @Query('page') pageNumber: number,
      @Query('limit') rowsPerPage: number,
      @Query('frequency') frequency: BillingFrequency,
      @Query('paidBy') paidBy: string | Types.ObjectId,
      @Query('isActive') isActive: boolean,
      @Query('from') from: Date,
      @Query('to') to: Date,
      @Query('sortBy') sortBy: string,
      @Query('sortOrder') sortOrder: number,
      @CurrentUser() user: IUser,
    ) {
      const filter = {
        frequency,
        paidBy,
        isActive,
        from,
        to,
        sortBy,
        sortOrder,
      };
  
    //   return this.billingService.getBillings(pageNumber, rowsPerPage, filter, user);
    }
  
    // /**
    //  * GET /billing/billing/:billingId
    //  * Full single billing (for edit view etc).
    //  */
    // @Get('billing/:billingId')
    // @UseGuards(RolesGuard)
    // @Roles(USER_ROLE.user, USER_ROLE.admin)
    // @ResponseMessage('Billing details fetched successfully')
    // async getSingleBilling(
    //   @Param('billingId', ValidateMongoId) billingId: string,
    //   @CurrentUser() user: IUser,
    // ) {
    //   return this.billingService.getSingleBilling(billingId, user);
    // }
  
    // /**
    //  * POST /billing/add
    //  * Create a new recurring billing entry.
    //  */
    // @Post('add')
    // @UseGuards(RolesGuard)
    // @Roles(USER_ROLE.user, USER_ROLE.admin)
    // @ApiBody({ type: AddBillingDto })
    // @ResponseMessage('Billing created successfully')
    // async addBilling(
    //   @Body() body: AddBillingDto,
    //   @CurrentUser() user: IUser,
    // ) {
    //   return this.billingService.addBilling(body, user);
    // }
  
    // /**
    //  * PUT /billing/edit/:billingId
    //  * Edit billing meta (amount, frequency, dates, sharedBy, etc).
    //  */
    // @Put('edit/:billingId')
    // @UseGuards(RolesGuard)
    // @Roles(USER_ROLE.user, USER_ROLE.admin)
    // @ApiBody({ type: EditBillingDto })
    // @ResponseMessage('Billing updated successfully')
    // async editBilling(
    //   @Param('billingId', ValidateMongoId) billingId: string,
    //   @Body() body: EditBillingDto,
    //   @CurrentUser() user: IUser,
    // ) {
    //   return this.billingService.editBilling(billingId, body, user);
    // }
  
    // /**
    //  * DELETE /billing/delete/:billingId
    //  * Hard delete the billing entry (cron will no longer process it).
    //  */
    // @Delete('delete/:billingId')
    // @UseGuards(RolesGuard)
    // @Roles(USER_ROLE.user, USER_ROLE.admin)
    // @ResponseMessage('Billing deleted successfully')
    // async deleteBilling(
    //   @Param('billingId', ValidateMongoId) billingId: string,
    //   @CurrentUser() user: IUser,
    // ) {
    //   return this.billingService.deleteBilling(billingId, user);
    // }
  }