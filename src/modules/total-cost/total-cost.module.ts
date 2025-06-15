import { Module } from '@nestjs/common';
import { TotalCostController } from './total-cost.controller';
import { TotalCostService } from './services/total-cost.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
  ],
  controllers: [TotalCostController],
  providers: [TotalCostService]
})
export class TotalCostModule { }
