import { Controller, Get, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from 'src/modules/users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { IUser } from 'src/modules/users/user/users.interface';
import { PlansService } from './plans.service';

@ApiTags('Plan')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('plan')
export class PlansController {

	constructor(private readonly plansService: PlansService) { }

	// Your plan, and how many receipt scans are left today
	@Get()
	@UseGuards(RolesGuard)
	@Roles(USER_ROLE.user, USER_ROLE.admin)
	@ResponseMessage('Your plan')
	async myPlan(@CurrentUser() user: IUser) {
		return await this.plansService.myPlan(String(user._id));
	}
}
