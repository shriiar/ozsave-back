import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { IncomeService } from './services/income.service';
import { AddIncomeDto, EditIncomeDto } from './income.validation';
import { PayService } from './services/pay.service';
import { AddPayDto, ConfirmIncomeDto, EditPayDto, MissedIncomeDto } from './pay.validation';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';

@ApiTags('Income')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('income')
export class IncomeController {

    constructor(
        private readonly incomeService: IncomeService,
        private readonly payService: PayService,
    ) { }

    /* ---------- pays that repeat, and confirming paydays ---------- */

    // Top of the Income tab: paydays to confirm, what's still to come, the person's pays
    @Get('overview')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async overview(@CurrentUser() user: IUser) {
        return this.payService.overview(user);
    }

    @Get('pays')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async listPays(@CurrentUser() user: IUser) {
        return this.payService.listPays(user);
    }

    @Post('pays')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddPayDto })
    @ResponseMessage('Pay set up')
    async addPay(@Body() body: AddPayDto, @CurrentUser() user: IUser) {
        return this.payService.addPay(body, user);
    }

    @Put('pays/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditPayDto })
    async editPay(@Param('id') id: string, @Body() body: EditPayDto, @CurrentUser() user: IUser) {
        return this.payService.editPay(id, body, user);
    }

    @Post('pays/:id/stop')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Pay stopped')
    async stopPay(@Param('id') id: string, @CurrentUser() user: IUser) {
        return this.payService.stopPay(id, user);
    }

    @Post('pays/:id/resume')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ schema: { properties: { nextPayday: { type: 'string', example: '2026-12-18' } } } })
    async resumePay(@Param('id') id: string, @Body('nextPayday') nextPayday: string, @CurrentUser() user: IUser) {
        return this.payService.resumePay(id, String(nextPayday ?? ''), user);
    }

    @Delete('pays/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage('Pay deleted')
    async deletePay(@Param('id') id: string, @CurrentUser() user: IUser) {
        return this.payService.deletePay(id, user);
    }

    // "It arrived" (optionally another amount, date or a note)
    @Post('confirm/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: ConfirmIncomeDto })
    @ResponseMessage('Marked as received')
    async confirm(@Param('id') id: string, @Body() body: ConfirmIncomeDto, @CurrentUser() user: IUser) {
        return this.payService.confirm(id, body, user);
    }

    // "Didn't get paid"
    @Post('missed/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: MissedIncomeDto })
    async missed(@Param('id') id: string, @Body() body: MissedIncomeDto, @CurrentUser() user: IUser) {
        return this.payService.missed(id, body, user);
    }

    // income.controller.ts
    @Get("incomes")
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: "page", required: false })
    @ApiQuery({ name: "limit", required: false })
    @ApiQuery({ name: "cursor", required: false, description: "Base64 cursor token for infinite scroll" })
    @ApiQuery({ name: "source", required: false })
    @ApiQuery({ name: "incomeType", required: false, description: "tfn | abn | cash" })
    @ApiQuery({ name: "from", required: false })
    @ApiQuery({ name: "to", required: false })
    @ApiQuery({ name: "status", required: false, description: "received | pending | missed | all (default: all but missed)" })
    @ApiQuery({ name: "sortBy", required: false })
    @ApiQuery({ name: "sortOrder", required: false })
    async getIncomes(
      @Query("page") pageRaw: string,
      @Query("limit") limitRaw: string,
      @Query("cursor") cursor: string,

      @Query("name") name: string,
      @Query("source") source: string,
      @Query("incomeType") incomeType: string,
      @Query("from") from: string, // keep string, parse in service like costs
      @Query("to") to: string,
      @Query("status") status: string,

      @Query("sortBy") sortBy: string,
      @Query("sortOrder") sortOrderRaw: string,

      @CurrentUser() user: IUser
    ) {
      const page = pageRaw ? Number(pageRaw) : 1;
      const limit = limitRaw ? Number(limitRaw) : 10;
      const sortOrder = sortOrderRaw ? Number(sortOrderRaw) : -1;

      const filter = { cursor, name, source, incomeType, from, to, status, sortBy, sortOrder };
    
      const cursorClean = typeof cursor === "string" ? cursor.trim() : "";
    
      const isCursorMode = !!cursorClean || !pageRaw;
    
      if (isCursorMode) {
        return await this.incomeService.getIncomesCursor(limit, filter, user, cursorClean || undefined);
      }
    
      return await this.incomeService.getIncomes(page, limit, filter, user);
    }

    @Get('income/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async getIncomeById(
        @Param('id') id: string,
        @CurrentUser() user: IUser,
    ) {
        return this.incomeService.getIncomeById(id, user);
    }

    @Post('add')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddIncomeDto })
    @ResponseMessage("Income added successfully")
    async addIncome(
        @Body() body: AddIncomeDto,
        @CurrentUser() user: IUser,
    ) {
        return this.incomeService.addIncome(body, user);
    }

    @Put('edit/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    async editIncome(
        @Param('id') id: string,
        @Body() dto: EditIncomeDto,
        @CurrentUser() user: IUser,
    ) {
        return this.incomeService.editIncome(id, dto, user);
    }

    @Delete('delete/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Income deleted successfully")
    async deleteIncome(
        @Param('id') id: string,
        @CurrentUser() user: IUser,
    ) {
        return this.incomeService.deleteIncome(id, user);
    }
}
