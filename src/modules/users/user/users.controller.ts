import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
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

    // What still has to be done before you can leave your house: one checklist, every step at once
    @Get('leave-check')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Leave checklist")
    async leaveCheck(@CurrentUser() user: IFullUser) {
        return await this.usersService.leaveCheck(user);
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

    // Delete your own account. Optional `appleAuthorizationCode` (from a fresh Sign in with Apple) lets
    // the server revoke Apple sign-in too.
    @Post('delete-account')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.user, USER_ROLE.admin)
    @ResponseMessage("Account deleted")
    async deleteAccount(
        @CurrentUser() user: IFullUser,
        @Body() body: { appleAuthorizationCode?: string },
    ) {
        const code = typeof body?.appleAuthorizationCode === 'string' ? body.appleAuthorizationCode.slice(0, 2000) : undefined;
        return await this.usersService.deleteAccount(user, code);
    }
}
