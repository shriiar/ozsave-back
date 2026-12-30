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
import { AddLoanDto, EditLoanDto, EditPaybackDto, PaybackDto, WrongDto } from './loan.validation';

/** Loans: only the people on a loan ever see it (see services/loan.service.ts) */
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

    /* ---------------- the loan (only the person who added it changes or deletes it) ---------------- */

    @Post('add')
    @ApiBody({ type: AddLoanDto })
    @ResponseMessage('Loan added')
    async add(@Body() body: AddLoanDto, @CurrentUser() user: IUser) {
        return await this.loans.add(body, user);
    }

    @Put(':id')
    @ApiBody({ type: EditLoanDto })
    @ResponseMessage('Loan changed')
    async edit(@Param('id', ValidateMongoId) id: string, @Body() body: EditLoanDto, @CurrentUser() user: IUser) {
        return await this.loans.edit(id, body, user);
    }

    @Delete(':id')
    @ResponseMessage('Loan deleted')
    async remove(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.remove(id, user);
    }

    /** The other person: "Tell Cara it's wrong" (a message only) */
    @Post(':id/wrong')
    @ApiBody({ type: WrongDto })
    @ResponseMessage('Message sent')
    async wrong(@Param('id', ValidateMongoId) id: string, @Body() body: WrongDto, @CurrentUser() user: IUser) {
        return await this.loans.wrong(id, body, user);
    }

    /* ---------------- payments (each person changes their own; the person who added the loan, any) ---------------- */

    @Post(':id/payments')
    @ApiBody({ type: PaybackDto })
    @ResponseMessage('Payment added')
    async addPayment(@Param('id', ValidateMongoId) id: string, @Body() body: PaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.addPayment(id, body, user);
    }

    @Put(':id/payments/:paybackId')
    @ApiBody({ type: EditPaybackDto })
    @ResponseMessage('Payment changed')
    async editPayment(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @Body() body: EditPaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.editPayment(id, paybackId, body, user);
    }

    @Delete(':id/payments/:paybackId')
    @ResponseMessage('Payment deleted')
    async deletePayment(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.deletePayment(id, paybackId, user);
    }

    /* ---------------- app versions from before (TestFlight) ---------------- */

    @Post(':id/received')
    @ApiBody({ type: PaybackDto })
    @ResponseMessage('Payment added')
    async received(@Param('id', ValidateMongoId) id: string, @Body() body: PaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.addPayment(id, body, user);
    }

    @Post(':id/paybacks')
    @ApiBody({ type: PaybackDto })
    @ResponseMessage('Payment added')
    async askPayback(@Param('id', ValidateMongoId) id: string, @Body() body: PaybackDto, @CurrentUser() user: IUser) {
        return await this.loans.addPayment(id, body, user);
    }

    @Delete(':id/paybacks/:paybackId/counted')
    @ResponseMessage('Payment deleted')
    async removePayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.deletePayment(id, paybackId, user);
    }

    @Delete(':id/paybacks/:paybackId')
    @ResponseMessage('Payment deleted')
    async cancelPayback(@Param('id', ValidateMongoId) id: string, @Param('paybackId', ValidateMongoId) paybackId: string, @CurrentUser() user: IUser) {
        return await this.loans.deletePayment(id, paybackId, user);
    }

    @Put(':id/forgive')
    @ResponseMessage('Loan marked as paid back')
    async forgive(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.loans.forgive(id, user);
    }

    @Put(':id/paybacks/:paybackId/accept')
    acceptPayback() {
        return this.loans.noLongerNeeded();
    }

    @Put(':id/paybacks/:paybackId/reject')
    rejectPayback() {
        return this.loans.noLongerNeeded();
    }

    @Put(':id/confirm')
    confirm() {
        return this.loans.noLongerNeeded();
    }

    @Put(':id/decline')
    decline() {
        return this.loans.noLongerNeeded();
    }
}
