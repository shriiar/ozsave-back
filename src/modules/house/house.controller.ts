import { Body, Controller, Delete, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { HouseService } from './services/house.service';
import { AddHouseDto, JoinHouseDto } from './house.validation';
import { HouseJoinService, REQUEST_SENT } from './services/house-join.service';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { IFullUser } from '../users/user/users.interface';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { USER_ROLE } from '../users/user/users.constant';

@ApiTags('House')
@Controller('house')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
export class HouseController {

    constructor(
        private readonly houseService: HouseService,
        private readonly joinService: HouseJoinService,
    ) { }

    @Post('create')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user)
    @ApiBody({ type: AddHouseDto })
	@ResponseMessage("House added successfully")
    async addHouse(
        @Body() body: AddHouseDto,
		@CurrentUser() user: IFullUser
    ) {
        return await this.houseService.addHouse(body, user);
    }

    // ---- house code and join requests ----

    @Get('code')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("House code")
    async getCode(@CurrentUser() user: IFullUser) {
        return await this.joinService.getCode(user);
    }

    @Put('code/new')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("New house code made")
    async renewCode(@CurrentUser() user: IFullUser) {
        return await this.joinService.renewCode(user);
    }

    @Post('join-request')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ApiBody({ type: JoinHouseDto })
    @ResponseMessage(REQUEST_SENT)
    async sendJoinRequest(@Body() body: JoinHouseDto, @CurrentUser() user: IFullUser) {
        return await this.joinService.sendRequest(body.code, user);
    }

    @Get('join-request')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Your join request")
    async myJoinRequest(@CurrentUser() user: IFullUser) {
        return await this.joinService.myRequest(user);
    }

    @Delete('join-request')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Request cancelled")
    async cancelJoinRequest(@CurrentUser() user: IFullUser) {
        return await this.joinService.cancelRequest(user);
    }

    @Get('requests')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Join requests")
    async houseRequests(@CurrentUser() user: IFullUser) {
        return await this.joinService.houseRequests(user);
    }

    @Put('requests/:id/approve')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Request approved")
    async approve(@Param('id') id: string, @CurrentUser() user: IFullUser) {
        return await this.joinService.approve(id, user);
    }

    @Put('requests/:id/decline')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Request declined")
    async decline(@Param('id') id: string, @CurrentUser() user: IFullUser) {
        return await this.joinService.decline(id, user);
    }
}
