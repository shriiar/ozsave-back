import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from 'src/modules/users/user/users.module';
import { PlansController } from './plans.controller';
import { PlansService } from './plans.service';

/** Plans (everyone is on Free for now) and the daily allowances that come with them */
@Module({
	imports: [DatabaseModule, UsersModule],
	controllers: [PlansController],
	providers: [PlansService],
	exports: [PlansService],
})
export class PlansModule { }
