import { Body, Controller, Get, Post, Put, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { CrmService } from './crm.service';
import { RfmSettingsService } from './rfm-settings.service';
import { CustomerFilterDto } from './dto/customer-filter.dto';
import { UpdateRfmSettingsDto } from './dto/rfm-settings.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';

@ApiTags('crm')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('crm')
export class CrmController {
  constructor(
    private readonly crmService: CrmService,
    private readonly settingsService: RfmSettingsService,
  ) {}

  @Get('customers')
  @ApiOperation({ summary: 'لیست مشتریان با فیلدهای RFM و فیلتر سگمنت (admin)' })
  getCustomers(@Query() filter: CustomerFilterDto) {
    return this.crmService.getCustomers(filter);
  }

  @Get('segments')
  @ApiOperation({ summary: 'تعداد مشتری در هر سگمنت (admin)' })
  getSegments() {
    return this.crmService.getSegmentCounts();
  }

  @Post('recompute-rfm')
  @ApiOperation({ summary: 'بازمحاسبه‌ی گروهی امتیازها و سگمنت‌های RFM (admin)' })
  recompute() {
    return this.crmService.recomputeAll();
  }

  @Get('rfm-settings')
  @ApiOperation({ summary: 'معیارهای سگمنت‌بندی RFM (admin)' })
  getRfmSettings() {
    return this.settingsService.getSettings();
  }

  /**
   * Saving new thresholds recomputes immediately: segments are stored on the user row, so
   * without it the panel would show the old labels until the next nightly run and the admin
   * would have no way to tell whether their change took effect.
   */
  @Put('rfm-settings')
  @ApiOperation({
    summary: 'ویرایش معیارهای RFM و بازمحاسبه‌ی فوری سگمنت‌ها (admin)',
  })
  async updateRfmSettings(@Body() dto: UpdateRfmSettingsDto) {
    const settings = await this.settingsService.updateSettings(dto);
    const { updated } = await this.crmService.recomputeAll();
    return { settings, updated };
  }
}
