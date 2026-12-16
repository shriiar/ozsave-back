import { Body, Controller, Delete, Get, Param, Post, Put, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { IUser } from '../users/user/users.interface';
import { GoalsService } from './services/goals.service';
import { AddGoalDto, CloseGoalDto, EditGoalDto, GoalAmountDto, GoalMoreTimeDto } from './goal.validation';

@ApiTags('Goals')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(USER_ROLE.user, USER_ROLE.admin)
@Controller('goals')
export class GoalsController {
    constructor(private readonly goalsService: GoalsService) {}

    /** Your goals, each with where it's heading, plus a summary for the dashboard card */
    @Get()
    async list(@CurrentUser() user: IUser) {
        return this.goalsService.listGoals(user);
    }

    @Post()
    @ApiBody({ type: AddGoalDto })
    @ResponseMessage('Goal added')
    async add(@Body() body: AddGoalDto, @CurrentUser() user: IUser) {
        return this.goalsService.addGoal(body, user);
    }

    @Put(':id')
    @ApiBody({ type: EditGoalDto })
    @ResponseMessage('Goal saved')
    async edit(@Param('id') id: string, @Body() body: EditGoalDto, @CurrentUser() user: IUser) {
        return this.goalsService.editGoal(id, body, user);
    }

    /** "Update what I have": how much they really have for this goal now (replaces the estimate) */
    @Post(':id/saved')
    @ApiBody({ type: GoalAmountDto })
    @ResponseMessage('Updated')
    async setSaved(@Param('id') id: string, @Body() body: GoalAmountDto, @CurrentUser() user: IUser) {
        return this.goalsService.setSaved(id, body, user);
    }

    /** "Give me more time": a new date. It keeps what it has and starts collecting again from today */
    @Post(':id/more-time')
    @ApiBody({ type: GoalMoreTimeDto })
    @ResponseMessage('Goal moved')
    async moreTime(@Param('id') id: string, @Body() body: GoalMoreTimeDto, @CurrentUser() user: IUser) {
        return this.goalsService.moreTime(id, body, user);
    }

    /** "Close this goal": it stops taking money and moves to "Finished goals" */
    @Post(':id/close')
    @ApiBody({ type: CloseGoalDto })
    @ResponseMessage('Goal closed')
    async close(@Param('id') id: string, @Body() body: CloseGoalDto, @CurrentUser() user: IUser) {
        return this.goalsService.closeGoal(id, body, user);
    }

    @Delete(':id')
    @ResponseMessage('Goal deleted')
    async remove(@Param('id') id: string, @CurrentUser() user: IUser) {
        return this.goalsService.deleteGoal(id, user);
    }
}
