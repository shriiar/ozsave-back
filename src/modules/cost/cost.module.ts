import { Module } from '@nestjs/common';
import { CostController } from './cost.controller';
import { CostService } from './services/cost.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from 'src/modules/users/user/users.module';
import { CommonService } from 'src/common/services/common.service';
import { BalanceModule } from '../balance/balance.module';
import { UserAnalyticsModule } from '../user-analytics/user-analytics.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    BalanceModule,
    UserAnalyticsModule
  ],
  controllers: [CostController],
  providers: [CostService, CommonService],
  exports: [CostService]
})
export class CostModule { }
