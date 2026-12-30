import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { USER_ROLE } from '../users/user/users.constant';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from '../users/user/users.interface';
import { SettlementService } from './services/settlement.service';
import { AddSettlementDto, EditSettlementDto, ReceivedSettlementDto } from './settlement.validation';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';

@ApiTags('Settlement')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('settlement')
export class SettlementController {

    constructor(
        private readonly settlementService: SettlementService,
    ) { }

    @Post('add')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: AddSettlementDto })
    @ResponseMessage("Payment sent for them to confirm")
    async settleUp(
        @Body() body: AddSettlementDto,
        @CurrentUser() user: IUser
    ) {
        return await this.settlementService.addSettlement(body, user);
    }

    // the person owed records money they got: counts straight away
    @Post('received')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: ReceivedSettlementDto })
    @ResponseMessage("Payment recorded")
    async received(
        @Body() body: ReceivedSettlementDto,
        @CurrentUser() user: IUser
    ) {
        return await this.settlementService.recordReceived(body, user);
    }

    @Put('edit/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: EditSettlementDto })
    @ResponseMessage("Payment updated and sent again")
    async editSettlement(
        @Param('id', ValidateMongoId) id: string,
        @Body() body: EditSettlementDto,
        @CurrentUser() user: IUser
    ) {
        return await this.settlementService.editSettlement(id, body, user);
    }

    @Delete('delete/:id')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Payment removed")
    async deleteSettlement(
        @Param('id', ValidateMongoId) id: string,
        @CurrentUser() user: IUser
    ) {
        return await this.settlementService.deleteSettlement(id, user);
    }

    // payments waiting for me to accept, and mine still waiting or rejected
    @Get('requests')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Payment requests")
    async requests(@CurrentUser() user: IUser) {
        return await this.settlementService.myRequests(user);
    }

    @Put(':id/accept')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Payment accepted")
    async accept(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.settlementService.acceptSettlement(id, user);
    }

    @Put(':id/reject')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Payment rejected")
    async reject(@Param('id', ValidateMongoId) id: string, @CurrentUser() user: IUser) {
        return await this.settlementService.rejectSettlement(id, user);
    }
}
