import { Module } from '@nestjs/common';
import { BankingController } from './banking.controller';
import { BankingService } from './services/banking.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
  ],
  controllers: [BankingController],
  providers: [BankingService]
})
export class BankingModule {}
