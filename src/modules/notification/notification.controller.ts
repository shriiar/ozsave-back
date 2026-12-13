import { Body, Controller, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { IFullUser } from '../users/user/users.interface';
import { NotificationService } from './services/notification.service';
import { NotificationSettingsDto, PushTokenDto, RemovePushTokenDto } from './notification.validation';

@ApiTags('Notifications')
@ApiBearerAuth()
@Controller('notifications')
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(USER_ROLE.user, USER_ROLE.admin)
export class NotificationController {
    constructor(private readonly notificationService: NotificationService) { }

    /** This phone can now get pushes for the signed-in account */
    @Put('token')
    @ApiBody({ type: PushTokenDto })
    @ResponseMessage('Notifications set up on this phone')
    async saveToken(@Body() body: PushTokenDto, @CurrentUser() user: IFullUser) {
        return await this.notificationService.saveToken(user, body.token, body.platform);
    }

    /** Signing out: stop pushes to this phone */
    @Put('token/remove')
    @ApiBody({ type: RemovePushTokenDto })
    @ResponseMessage('Notifications stopped on this phone')
    async removeToken(@Body() body: RemovePushTokenDto, @CurrentUser() user: IFullUser) {
        return await this.notificationService.removeToken(user, body.token);
    }

    /** The Profile switch */
    @Put('settings')
    @ApiBody({ type: NotificationSettingsDto })
    @ResponseMessage('Notification setting saved')
    async settings(@Body() body: NotificationSettingsDto, @CurrentUser() user: IFullUser) {
        return await this.notificationService.setEnabled(user, body.enabled);
    }
}
