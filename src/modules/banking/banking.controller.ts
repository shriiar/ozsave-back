import { Body, Controller, Get, Post, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { JwtAuthGuard } from 'src/guards/jwt-auth.guard';
import { RolesGuard } from 'src/guards/roles.guard';
import { Roles } from 'src/common/decorators/roles.decorator';
import { USER_ROLE } from '../users/user/users.constant';
import { ResponseMessage } from 'src/common/decorators/response_message.decorator';
import { IUser } from '../users/user/users.interface';
import { BankingService } from './services/banking.service';
import { CurrentUser } from 'src/common/decorators/user.decorator';

@ApiTags('Banking')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard)
@Controller('banking')
export class BankingController {
  constructor(private readonly bankingService: BankingService) { }

  // @Get('connect')
  // @UseGuards(RolesGuard)
  // @Roles(USER_ROLE.user, USER_ROLE.admin)
  // @ResponseMessage('Consent URL generated')
  // connect(@CurrentUser() user: IUser) {
  //   return this.bankingService.connectCommBank(user);
  // }

  // @Get('status')
  // @UseGuards(RolesGuard)
  // @Roles(USER_ROLE.user, USER_ROLE.admin)
  // @ResponseMessage('Banking status')
  // status(@CurrentUser() user: IUser) {
  //   return this.bankingService.getBankingStatus(user);
  // }

  // @Post('refresh')
  // @UseGuards(RolesGuard)
  // @Roles(USER_ROLE.user, USER_ROLE.admin)
  // @ResponseMessage('Banking refresh triggered')
  // refresh(@CurrentUser() user: IUser) {
  //   return this.bankingService.refreshBasiqConnections(user);
  // }

  // @Get('accounts')
  // @UseGuards(RolesGuard)
  // @Roles(USER_ROLE.user, USER_ROLE.admin)
  // getAccounts(@CurrentUser() user: IUser) {
  //   return this.bankingService.getBasiqAccounts(user);
  // }

  // @Get('connections')
  // @UseGuards(RolesGuard)
  // @Roles(USER_ROLE.user, USER_ROLE.admin)
  // getConnections(@CurrentUser() user: IUser) {
  //   return this.bankingService.getBasiqConnections(user);
  // }
}