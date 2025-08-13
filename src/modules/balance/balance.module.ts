import { Module } from '@nestjs/common';
import { BalanceController } from './balance.controller';
import { BalanceService } from './services/balance.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from 'src/modules/users/user/users.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
  ],
  controllers: [BalanceController],
  providers: [BalanceService],
  exports: [BalanceService]
})
export class BalanceModule { }
