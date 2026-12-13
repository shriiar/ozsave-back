import { Global, Module } from '@nestjs/common';
import { DatabaseModule } from 'src/common/database/database.module';
import { UsersModule } from '../users/user/users.module';
import { NotificationController } from './notification.controller';
import { NotificationService } from './services/notification.service';

// Global: costs, bills, the bill job and house requests all send through it
@Global()
@Module({
    imports: [DatabaseModule, UsersModule], // UsersModule: the roles check on the routes
    providers: [NotificationService],
    controllers: [NotificationController],
    exports: [NotificationService],
})
export class NotificationModule { }
