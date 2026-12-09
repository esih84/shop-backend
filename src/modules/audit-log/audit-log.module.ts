import { Global, Module } from '@nestjs/common';
import { APP_INTERCEPTOR } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AdminActivityLog } from './entities/admin-activity-log.entity';
import { AuditLogService } from './audit-log.service';
import { AuditLogController } from './audit-log.controller';
import { AdminAuditInterceptor } from './admin-audit.interceptor';

/** Global so any service can inject AuditLogService without importing this module. */
@Global()
@Module({
  imports: [TypeOrmModule.forFeature([AdminActivityLog])],
  controllers: [AuditLogController],
  providers: [
    AuditLogService,
    { provide: APP_INTERCEPTOR, useClass: AdminAuditInterceptor },
  ],
  exports: [AuditLogService],
})
export class AuditLogModule {}
