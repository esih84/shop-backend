import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CancellationReasonsService } from './cancellation-reasons.service';
import {
  CreateCancellationReasonDto,
  ReasonStatsQueryDto,
} from './dto/cancellation-reason.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';

@ApiTags('cancellation-reasons')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('cancellation-reasons')
export class CancellationReasonsController {
  constructor(private readonly reasonsService: CancellationReasonsService) {}

  @Get()
  findAll(@Query('page') page = 1, @Query('limit') limit = 20) {
    return this.reasonsService.findAll(page, limit);
  }

  // Specific routes must be declared before ':id'.
  @Get('active')
  findActive() {
    return this.reasonsService.findActive();
  }

  @Get('stats')
  getStats(@Query() query: ReasonStatsQueryDto) {
    const from = query.from ?? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const to = query.to ?? new Date();
    return this.reasonsService.getStats(from, to);
  }

  @Post()
  create(@Body() dto: CreateCancellationReasonDto) {
    return this.reasonsService.create(dto);
  }

  @Put(':id')
  update(
    @Param('id') id: string,
    @Body() dto: Partial<CreateCancellationReasonDto>,
  ) {
    return this.reasonsService.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id') id: string) {
    return this.reasonsService.remove(id);
  }
}
