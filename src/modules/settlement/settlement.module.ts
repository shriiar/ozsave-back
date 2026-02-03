import { Module } from '@nestjs/common';
import { SettlementController } from './settlement.controller';
import { SettlementService } from './services/settlement.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { BalanceModule } from '../balance/balance.module';
import { CommonService } from 'src/common/services/common.service';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    BalanceModule
  ],
  controllers: [SettlementController],
  providers: [SettlementService, CommonService]
})
export class SettlementModule { }
