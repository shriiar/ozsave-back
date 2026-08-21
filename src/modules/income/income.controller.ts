import { Body, Controller, Delete, Get, Param, Patch, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiQuery, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { IncomeService } from './services/income.service';
import { AddIncomeDto, EditIncomeDto } from './income.validation';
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
    ) { }

    // income.controller.ts
    @Get("incomes")
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiQuery({ name: "page", required: false })
    @ApiQuery({ name: "limit", required: false })
    @ApiQuery({ name: "cursor", required: false, description: "Base64 cursor token for infinite scroll" })
    @ApiQuery({ name: "name", required: false })
    @ApiQuery({ name: "source", required: false })
    @ApiQuery({ name: "incomeType", required: false, description: "tfn | abn | cash" })
    @ApiQuery({ name: "from", required: false })
    @ApiQuery({ name: "to", required: false })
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

      @Query("sortBy") sortBy: string,
      @Query("sortOrder") sortOrderRaw: string,

      @CurrentUser() user: IUser
    ) {
      const page = pageRaw ? Number(pageRaw) : 1;
      const limit = limitRaw ? Number(limitRaw) : 10;
      const sortOrder = sortOrderRaw ? Number(sortOrderRaw) : -1;

      const filter = { cursor, name, source, incomeType, from, to, sortBy, sortOrder };
    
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
