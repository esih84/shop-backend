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
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { ShippingMethodsService } from './shipping-methods.service';
import { CreateShippingMethodDto } from './dto/shipping-method.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('shipping-methods')
@Controller('shipping-methods')
export class ShippingMethodsController {
  constructor(private readonly methodsService: ShippingMethodsService) {}

  // Specific routes must be declared before any ':param' route.
  @Get('active')
  @Public()
  @ApiOperation({ summary: 'روش‌های ارسال فعال (برای چک‌اوت فروشگاه)' })
  findActive() {
    return this.methodsService.findActive();
  }

  /** What a customer in `city` sees when the order ships from `warehouseId` (panel preview). */
  @Get('preview')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  preview(@Query('city') city = '', @Query('warehouseId') warehouseId?: string) {
    return this.methodsService.preview(city.trim(), warehouseId || undefined);
  }

  @Get()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'لیست روش‌های ارسال (ادمین)' })
  findAll(@Query('page') page = 1, @Query('limit') limit = 20) {
    return this.methodsService.findAll(page, limit);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'ساخت روش ارسال (ادمین)' })
  create(@Body() dto: CreateShippingMethodDto) {
    return this.methodsService.create(dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'ویرایش روش ارسال (ادمین)' })
  update(
    @Param('id') id: string,
    @Body() dto: Partial<CreateShippingMethodDto>,
  ) {
    return this.methodsService.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'حذف روش ارسال (ادمین)' })
  remove(@Param('id') id: string) {
    return this.methodsService.remove(id);
  }
}
