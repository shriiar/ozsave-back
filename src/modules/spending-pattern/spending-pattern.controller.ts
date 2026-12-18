import { Body, Controller, Get, Param, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiBody, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { CurrentUser } from 'src/common/decorators/user.decorator';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { IUser } from '../users/user/users.interface';
import { SpendingPatternService } from './services/spending-pattern.service';
import { OneOffChoiceDto, WeekAnswerDto } from './spending-pattern.validation';

@ApiTags('Spending pattern')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, RolesGuard)
@Roles(USER_ROLE.user, USER_ROLE.admin)
@Controller('spending-pattern')
export class SpendingPatternController {
    constructor(private readonly patternService: SpendingPatternService) {}

    /** Your usual spending and this week against it (the dashboard card and the pattern page) */
    @Get()
    async view(@CurrentUser() user: IUser) {
        return this.patternService.view(user);
    }

    /** Names you've typed before, for Add Cost hints */
    @Get('names')
    async names(@CurrentUser() user: IUser) {
        return this.patternService.costNames(user);
    }

    /** "Was it a normal week?" for the week starting on that Monday */
    @Post('weeks/:weekStart')
    @ApiBody({ type: WeekAnswerDto })
    @ResponseMessage('Thanks')
    async answerWeek(@Param('weekStart') weekStart: string, @Body() body: WeekAnswerDto, @CurrentUser() user: IUser) {
        return this.patternService.answerWeek(user, weekStart, body);
    }

    /** Count a big buy as usual spending, or keep it as a one-off */
    @Post('one-offs/:costId')
    @ApiBody({ type: OneOffChoiceDto })
    @ResponseMessage('Saved')
    async chooseOneOff(@Param('costId') costId: string, @Body() body: OneOffChoiceDto, @CurrentUser() user: IUser) {
        return this.patternService.chooseOneOff(user, costId, body);
    }
}
