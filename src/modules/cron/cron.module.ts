import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { BalanceModule } from '../balance/balance.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CronBillingService } from './services/cron-billing.service';
import { UserAnalyticsModule } from '../user-analytics/user-analytics.module';

@Module({
    imports: [
        DatabaseModule,
        UsersModule,
        BalanceModule,
        UserAnalyticsModule,
    ],
    controllers: [],
    providers: [CronBillingService],
    exports: []
})
export class CronModule { }
