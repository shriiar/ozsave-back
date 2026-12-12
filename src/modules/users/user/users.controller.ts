import { Controller, Get, Param, Put, Query, UseGuards } from '@nestjs/common';
import { UsersService } from './services/users.service';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { USER_ROLE } from './users.constant';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { IFullUser } from './users.interface';
import { CurrentUser } from 'src/common/decorators/user.decorator';

@ApiTags('User')
@ApiBearerAuth()
@Controller('user')
@UseGuards(JwtAuthGuard)
export class UsersController {

    constructor(private readonly usersService: UsersService) { }

    // get current user profile
    @Get('profile')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("User profile fetched successfully")
    async getProfile(
        @CurrentUser() user: IFullUser
    ) {
        return await this.usersService.getProfile(user);
    }

    // get house invitations
    @Get('house-invitations')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user)
    @ResponseMessage("House invitations fetched successfully")
    async getHouseInvitations(
        @CurrentUser() user: IFullUser
    ) {
        return await this.usersService.getHouseInvitations(user);
    }

    @Put('accept-invitation/:house')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user)
    @ResponseMessage("Invitation accepted successfully")
    async acceptInvitation(
        @Param('house', ValidateMongoId) house: string,
        @CurrentUser() user: IFullUser
    ) {
        return await this.usersService.acceptInvitation(house, user);
    }

    @Put('decline-invitation/:house')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user)
    @ResponseMessage("Invitation declined successfully")
    async declineInvitation(
        @Param('house', ValidateMongoId) house: string,
        @CurrentUser() user: IFullUser
    ) {
        return await this.usersService.declineInvitation(house, user);
    }

    // leave house
    @Put('leave-house')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user)
    @ResponseMessage("Left house successfully")
    async leaveHouse(
        @CurrentUser() user: IFullUser,
        // true once they've agreed that bills they pay (shared with others) will be deleted
        @Query('confirmBills') confirmBills?: string,
    ) {
        return await this.usersService.leaveHouse(user, confirmBills === 'true');
    }
}
