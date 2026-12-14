import { Body, Controller, Get, Param, Post, Put, Query, UseGuards } from '@nestjs/common';
import { AdminService } from './services/admin.service';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IFullUser } from '../user/users.interface';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../user/users.constant';
import { ValidateMongoId } from 'src/common/exception-filters/mongodbId.filters';

@ApiTags('Admin')
@Controller('admin')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
export class AdminController {

    constructor(
        private readonly adminService: AdminService,
    ) { }

    // What still has to happen before this member can be removed: one checklist, every step at once
    @Get('remove-check/:userId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.admin)
    @ResponseMessage("Remove checklist")
    async removeCheck(
        @Param('userId', ValidateMongoId) userId: string,
        @CurrentUser() user: IFullUser,
    ) {
        return await this.adminService.removeCheck(userId, user);
    }

    // remove user from house
    @Put('remove-user/:userId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.admin)
    @ResponseMessage("User removed successfully")
    async removeUser(
        @Param('userId', ValidateMongoId) userId: string,
        @CurrentUser() user: IFullUser,
        // true once the admin has agreed that bills this member pays (shared with others) will be deleted
        @Query('confirmBills') confirmBills?: string,
    ) {
        return await this.adminService.removeUser(userId, user, confirmBills === 'true');
    }

    // the admin leaves while they're the only member: the house and everything in it is deleted
    @Put('leave-and-delete-house')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.admin)
    @ResponseMessage("House deleted")
    async leaveAndDeleteHouse(
        @CurrentUser() user: IFullUser,
        // true once they've agreed the house and all its costs, incomes and bills will be deleted
        @Query('confirm') confirm?: string,
    ) {
        return await this.adminService.leaveAndDeleteHouse(user, confirm === 'true');
    }

    // hand over control
    @Put('handover-control/:userId')
    @UseGuards(RolesGuard)
    @Roles(USER_ROLE.admin)
    @ResponseMessage("Control handed over successfully")
    async handOverControl(
        @Param('userId', ValidateMongoId) userId: string,
        @CurrentUser() user: IFullUser
    ) {
        return await this.adminService.handoverControl(userId, user);
    }

    // // get drop collection
    // @Post('drop-collection')
    // // @UseGuards(RolesGuard)
    // // @Roles(USER_ROLE.admin)
    // @ResponseMessage("Collection dropped successfully")
    // async dropCollection() {
    //     return await this.adminService.dropCollections();
    // }
}
