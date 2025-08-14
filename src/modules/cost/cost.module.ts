import { Module } from '@nestjs/common';
import { CostController } from './cost.controller';
import { CostService } from './services/cost.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from 'src/modules/users/user/users.module';
import { CommonService } from 'src/common/services/common.service';
import { BalanceModule } from '../balance/balance.module';
import { AnalyticsModule } from '../analytics/analytics.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    BalanceModule,
    AnalyticsModule
  ],
  controllers: [CostController],
  providers: [CostService, CommonService],
  exports: [CostService]
})
export class CostModule { }
