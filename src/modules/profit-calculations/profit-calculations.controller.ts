import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { ProfitCalculationsService } from './profit-calculations.service';
import {
  ListProfitCalculationsDto,
  PreviewProfitDto,
  SaveProfitCalculationDto,
} from './dto/profit-calculation.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { User } from '../users/entities/user.entity';
import { SkipAudit } from '../audit-log/decorators/skip-audit.decorator';

/** Cost figures are admin-only, so the whole controller is. */
@ApiTags('profit-calculations')
@ApiBearerAuth('access-token')
@Roles(Role.ADMIN)
@Controller('profit-calculations')
export class ProfitCalculationsController {
  constructor(private readonly service: ProfitCalculationsService) {}

  // Specific routes must be declared before ':id'.
  // Read-only despite being a POST (the rules are too large for a query string), and fired on
  // every edit in the calculator, so it must not fill the activity log.
  @Post('preview')
  @SkipAudit()
  @ApiOperation({ summary: 'Profit of a range of paid orders under the given cost rules (nothing is saved)' })
  preview(@Body() dto: PreviewProfitDto) {
    return this.service.preview(dto);
  }

  @Get()
  findAll(@Query() query: ListProfitCalculationsDto) {
    return this.service.findAll(query);
  }

  @Get(':id')
  findOne(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.findOne(id);
  }

  @Post()
  create(@CurrentUser() admin: User, @Body() dto: SaveProfitCalculationDto) {
    return this.service.create(dto, admin);
  }

  @Put(':id')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: SaveProfitCalculationDto) {
    return this.service.update(id, dto);
  }

  @Delete(':id')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.remove(id);
  }

  @Post(':id/apply')
  @ApiOperation({ summary: 'Write the rule costs onto the uncosted order lines of the range' })
  apply(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.apply(id);
  }

  @Post(':id/revert')
  @ApiOperation({ summary: 'Clear the costs this calculation wrote' })
  revert(@Param('id', ParseUUIDPipe) id: string) {
    return this.service.revert(id);
  }
}
