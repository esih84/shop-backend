import { Controller, Get, Header } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { PROVINCES, Province } from './iran-locations';

@ApiTags('locations')
@Controller('locations')
export class LocationsController {
  /**
   * Static data — the list only changes with a deploy, so it is cached hard by
   * the browser and served without touching the database.
   */
  @Get('provinces')
  @Public()
  @Header('Cache-Control', 'public, max-age=86400')
  @ApiOperation({ summary: 'لیست استان‌ها و شهرهای ایران' })
  getProvinces(): Province[] {
    return PROVINCES;
  }
}
