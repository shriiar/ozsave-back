import { Module } from '@nestjs/common';
import { DeepseekController } from './deepseek.controller';
import { DeepseekService } from './services/deepseek.service';
import { DeepseekReceiptService } from './services/deepseek-receipt.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from 'src/modules/users/user/users.module';
import { CostModule } from '../cost/cost.module';
import { PlansModule } from '../plans/plans.module';

/**
 * Everything that talks to DeepSeek lives here. The API key never leaves the backend.
 * CostModule must never import DeepseekModule back (circular dependency).
 */
@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    CostModule,
    PlansModule,
  ],
  controllers: [DeepseekController],
  providers: [DeepseekService, DeepseekReceiptService],
  exports: [DeepseekService]
})
export class DeepseekModule { }
