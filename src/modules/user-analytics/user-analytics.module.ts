import { Module } from '@nestjs/common';
import { UserAnalyticsController } from './user-analytics.controller';
import { UserAnalyticsService } from './services/user-analytics.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { UserIncomeAnalyticsService } from './services/user-income-analytics.service';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
  ],
  controllers: [UserAnalyticsController],
  providers: [UserAnalyticsService, UserIncomeAnalyticsService],
  exports: [UserAnalyticsService, UserIncomeAnalyticsService],
})
export class UserAnalyticsModule { }
