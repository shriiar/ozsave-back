import { Module } from '@nestjs/common';
import { IncomeController } from './income.controller';
import { IncomeService } from './services/income.service';
import { PayService } from './services/pay.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { CommonService } from 'src/common/services/common.service';
import { UserAnalyticsModule } from '../user-analytics/user-analytics.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    UserAnalyticsModule,
  ],
  controllers: [IncomeController],
  providers: [IncomeService, PayService, CommonService],
  exports: [PayService],
})
export class IncomeModule { }
