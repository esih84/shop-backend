import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { CrmService } from './crm.service';
import { RfmSegmentsService } from './rfm-segments.service';
import { CustomerFilterDto } from './dto/customer-filter.dto';
import {
  CreateRfmSegmentDto,
  ReorderSegmentsDto,
  UpdateRfmSegmentDto,
} from './dto/rfm-segment.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';

@ApiTags('crm')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('crm')
export class CrmController {
  constructor(
    private readonly crmService: CrmService,
    private readonly segmentsService: RfmSegmentsService,
  ) {}

  @Get('customers')
  @ApiOperation({ summary: 'لیست مشتریان با فیلدهای RFM و فیلتر سگمنت (admin)' })
  getCustomers(@Query() filter: CustomerFilterDto) {
    return this.crmService.getCustomers(filter);
  }

  @Post('recompute-rfm')
  @ApiOperation({ summary: 'بازمحاسبه‌ی گروهی امتیازها و سگمنت‌های RFM (admin)' })
  recompute() {
    return this.crmService.recomputeAll();
  }

  // ---- Segment definitions ----
  //
  // Every mutation recomputes right away. The segment is stored on the customer row, so
  // without it the panel would keep showing the previous labels and the operator would have
  // no way to tell whether their rule change did anything. Deleting also has to recompute,
  // otherwise users.rfm_segment keeps pointing at a key that no longer exists.

  @Get('segments')
  @ApiOperation({ summary: 'تعریف سطوح مشتری به ترتیب اولویت ارزیابی (admin)' })
  findSegments() {
    return this.segmentsService.findAll();
  }

  @Get('segments/counts')
  @ApiOperation({
    summary: 'تعداد مشتری در هر سطح، به‌همراه طبقه‌بندی‌نشده‌ها (admin)',
  })
  getSegmentCounts() {
    return this.crmService.getSegmentCounts();
  }

  @Post('segments')
  @ApiOperation({ summary: 'ساخت سطح مشتری جدید و بازمحاسبه (admin)' })
  async createSegment(@Body() dto: CreateRfmSegmentDto) {
    const segment = await this.segmentsService.create(dto);
    const { updated } = await this.crmService.recomputeAll();
    return { segment, updated };
  }

  @Put('segments/reorder')
  @ApiOperation({ summary: 'تغییر ترتیب ارزیابی سطوح و بازمحاسبه (admin)' })
  async reorderSegments(@Body() dto: ReorderSegmentsDto) {
    const segments = await this.segmentsService.reorder(dto);
    const { updated } = await this.crmService.recomputeAll();
    return { segments, updated };
  }

  @Put('segments/:id')
  @ApiOperation({ summary: 'ویرایش سطح مشتری و بازمحاسبه (admin)' })
  async updateSegment(
    @Param('id') id: string,
    @Body() dto: UpdateRfmSegmentDto,
  ) {
    const segment = await this.segmentsService.update(id, dto);
    const { updated } = await this.crmService.recomputeAll();
    return { segment, updated };
  }

  @Delete('segments/:id')
  @ApiOperation({ summary: 'حذف سطح مشتری و بازمحاسبه (admin)' })
  async removeSegment(@Param('id') id: string) {
    await this.segmentsService.remove(id);
    const { updated } = await this.crmService.recomputeAll();
    return { updated };
  }
}
