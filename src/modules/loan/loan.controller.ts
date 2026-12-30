import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { USER_ROLE } from '../users/user/users.constant';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
import { LoanService } from './services/loan.service';
import { AddLoanDto, EditLoanDto, PaybackDto } from './loan.validation';

/** Loans between two housemates: only the lender and the borrower ever see one (see services/loan.service.ts) */
@ApiTags('Loans')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(USER_ROLE.user, USER_ROLE.admin)
@Controller('loans')
export class LoanController {
    constructor(private readonly loans: LoanService) { }

    @Get()
    @ResponseMessage('Your loans')
    async list(@CurrentUser() user: IUser) {
        return await this.loans.list(user);
    }

    /* ---------------- the lender ---------------- */

    @Post('add')
    @ApiBody({ type: AddLoanDto })
    @ResponseMessage('Loan sent for them to confirm')
    async add(@Body() body: AddLoanDto, @CurrentUser() user: IUser) {
        return await this.loans.add(body, user);
    }

    @Put(':id')
    @ApiBody({ type: EditLoanDto })
    @ResponseMessage('Loan changed and sent again')
    async edit(@Param('id', ValidateMongoId) id: string, @Body() body: EditLoanDto, @CurrentUser() user: IUser) {
        return await this.loans.edit(id, body, user);
    }

    @Delete(':id')
    @ResponseMessage('Loan cancelled')
    async cancel(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.cancel(id, user);
    }

    @Post(':id/received')
    @ApiBody({ type: PaybackDto })
    @ResponseMessage('Payback saved')
    async received(@Param('id', ValidateMongoId) id: string, @Body() body: PaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.recordPayback(id, body, user);
    }

    @Put(':id/paybacks/:paybackId/accept')
    @ResponseMessage('Payback accepted')
    async acceptPayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.acceptPayback(id, paybackId, user);
    }

    @Put(':id/paybacks/:paybackId/reject')
    @ResponseMessage('Payback rejected')
    async rejectPayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.rejectPayback(id, paybackId, user);
    }

    @Delete(':id/paybacks/:paybackId/counted')
    @ResponseMessage('Payback removed')
    async removePayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.removePayback(id, paybackId, user);
    }

    @Put(':id/forgive')
    @ResponseMessage('The rest of the loan was let go')
    async forgive(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.forgive(id, user);
    }

    /* ---------------- the borrower ---------------- */

    @Put(':id/confirm')
    @ResponseMessage('Loan confirmed')
    async confirm(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.confirm(id, user);
    }

    @Put(':id/decline')
    @ResponseMessage('Loan turned down')
    async decline(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.decline(id, user);
    }

    @Post(':id/paybacks')
    @ApiBody({ type: PaybackDto })
    @ResponseMessage('Payback sent for them to accept')
    async askPayback(@Param('id', ValidateMongoId) id: string, @Body() body: PaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.askPayback(id, body, user);
    }

    @Delete(':id/paybacks/:paybackId')
    @ResponseMessage('Payback cancelled')
    async cancelPayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.cancelPayback(id, paybackId, user);
    }
}
