import { Controller, Get, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { AuditLogService } from './audit-log.service';
import { ListActivityLogsDto } from './dto/list-activity-logs.dto';

@ApiTags('admin-activity-logs')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('admin-activity-logs')
export class AuditLogController {
  constructor(private readonly auditLog: AuditLogService) {}

  @Get()
  @ApiOperation({ summary: 'لاگ فعالیت ادمین‌ها (admin)' })
  findAll(@Query() dto: ListActivityLogsDto) {
    return this.auditLog.findAll(dto);
  }

  @Get('actors')
  @ApiOperation({ summary: 'ادمین‌هایی که در لاگ ثبت شده‌اند (admin)' })
  getActors() {
    return this.auditLog.getActors();
  }
}
