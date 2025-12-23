import { Module } from '@nestjs/common';
import { IncomeController } from './income.controller';
import { IncomeService } from './services/income.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CommonService } from 'src/common/services/common.service';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    AnalyticsModule,
  ],
  controllers: [IncomeController],
  providers: [IncomeService, CommonService]
})
export class IncomeModule { }
