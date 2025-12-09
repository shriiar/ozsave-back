import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './services/billing.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { CostModule } from '../cost/cost.module';
import { House } from '../house/house.model';
import { HouseModule } from '../house/house.module';
import { BalanceModule } from '../balance/balance.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CommonService } from 'src/common/services/common.service';

@Module({
  imports: [
        DatabaseModule,
        UsersModule,
  ],
  controllers: [BillingController],
  providers: [BillingService, CommonService]
})
export class BillingModule {}
