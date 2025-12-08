import { Module } from '@nestjs/common';
import { BillingController } from './billing.controller';
import { BillingService } from './services/billing.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';

@Module({
  imports: [
        DatabaseModule,
        UsersModule,
  ],
  controllers: [BillingController],
  providers: [BillingService]
})
export class BillingModule {}
