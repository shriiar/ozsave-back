import { Logger, MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import envConfig from './common/config/envConfig';
import { DatabaseModule } from './common/database/database.module';
import { selectEnv } from './common/env/config';
import { UsersModule } from './modules/users/user/users.module';
import { GlobalLoggerMiddleware } from './middlewares/globalLogger';
import { AuthModule } from './modules/auth/auth.module';
import { HouseModule } from './modules/house/house.module';
import { AdminModule } from './modules/users/admin/admin.module';
import { SingleCostModule } from './modules/single-cost/single-cost.module';
import { HouseCostModule } from './modules/house-cost/house-cost.module';
import { ItemCostModule } from './modules/item-cost/item-cost.module';
import { TotalCostModule } from './modules/total-cost/total-cost.module';
import { CostModule } from './modules/cost/cost.module';
import { BalanceModule } from './modules/balance/balance.module';

@Module({
	imports: [
		ConfigModule.forRoot({
			envFilePath: selectEnv(),
			isGlobal: true,
			load: [envConfig],
		}),
		DatabaseModule,
		UsersModule,
		AuthModule,
		HouseModule,
		AdminModule,
		// SingleCostModule,
		// HouseCostModule,
		// ItemCostModule,
		// TotalCostModule,
		CostModule,
		BalanceModule,
	],
	controllers: [],
	providers: [Logger],
})
export class AppModule implements NestModule {
	configure(consumer: MiddlewareConsumer) {
		consumer.apply(GlobalLoggerMiddleware).forRoutes('*');
	}
}
