import { Logger, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { DEFAULT_THROTTLE, HttpThrottlerGuard } from './common/throttle/throttle';
import envConfig from './common/config/envConfig';
import { DatabaseModule } from './common/database/database.module';
import { selectEnv } from './common/env/config';
import { UsersModule } from './modules/users/user/users.module';
import { GlobalLoggerMiddleware } from './middlewares/globalLogger';
import { AuthModule } from './modules/auth/auth.module';
import { LegalModule } from './modules/legal/legal.module';
import { TestLoginModule, testLoginEnabled } from './modules/test-login/test-login.module';
import { HouseModule } from './modules/house/house.module';
import { AdminModule } from './modules/users/admin/admin.module';
import { CostModule } from './modules/cost/cost.module';
import { BalanceModule } from './modules/balance/balance.module';
import { AnalyticsModule } from './modules/analytics/analytics.module';
import { EmailModule } from './modules/email/email.module';
import { NotificationModule } from './modules/notification/notification.module';
import { BillingModule } from './modules/billing/billing.module';
import { ScheduleModule } from '@nestjs/schedule';
import { CronModule } from './modules/cron/cron.module';
import { BankingModule } from './modules/banking/banking.module';
import { IncomeModule } from './modules/income/income.module';
import { UserAnalyticsModule } from './modules/user-analytics/user-analytics.module';
import { UserIncomeAnalyticsService } from './modules/user-analytics/services/user-income-analytics.service';
import { UserCostAnalyticsService } from './modules/user-analytics/services/user-cost-analytics.service';
import { SettlementModule } from './modules/settlement/settlement.module';
import { GemeniModule } from './modules/gemeni/gemeni.module';
import { PlansModule } from './modules/plans/plans.module';
import { GoalsModule } from './modules/goals/goals.module';
import { SpendingPatternModule } from './modules/spending-pattern/spending-pattern.module';

@Module({
	imports: [
		ScheduleModule.forRoot(),
		ThrottlerModule.forRoot([DEFAULT_THROTTLE]),
		ConfigModule.forRoot({
			envFilePath: selectEnv(),
			isGlobal: true,
			load: [envConfig],
		}),
		DatabaseModule,
		AuthModule,
		UsersModule,
		HouseModule,
		AdminModule,
		CostModule,
		BalanceModule,
		AnalyticsModule,
		EmailModule,
		NotificationModule,
		BillingModule,
		CronModule,
		// BankingModule,
		IncomeModule,
		UserAnalyticsModule,
		SettlementModule,
		GemeniModule,
		PlansModule,
		GoalsModule,
		SpendingPatternModule,
		LegalModule,
		// TEST ONLY: dummy-account sign-in, loaded only by `yarn start:test` on the ozsave-test database
		...(testLoginEnabled() ? [TestLoginModule] : []),
	],
	controllers: [],
	providers: [Logger, UserCostAnalyticsService, { provide: APP_GUARD, useClass: HttpThrottlerGuard }],
})
export class AppModule implements NestModule {
	configure(consumer: MiddlewareConsumer) {
		consumer.apply(GlobalLoggerMiddleware).forRoutes('*');
	}
}
