import { Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { LoanController } from './loan.controller';
import { LoanService } from './services/loan.service';

// Loans between two housemates. Deliberately no BalanceModule: a loan never touches "who pays who".
@Module({
  imports: [DatabaseModule, UsersModule],
  controllers: [LoanController],
  providers: [LoanService],
})
export class LoanModule { }
