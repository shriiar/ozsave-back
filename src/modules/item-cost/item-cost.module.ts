import { Module } from '@nestjs/common';
import { ItemCostService } from './services/item-cost.service';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { ItemCostController } from './item-cost.controller';
import { CommonService } from 'src/common/services/common.service';

@Module({
  imports: [
    DatabaseModule,
    UsersModule,
    ItemCostModule
  ],
  controllers: [ItemCostController],
  providers: [ItemCostService, CommonService]
})
export class ItemCostModule { }
