import {
  Controller,
  Get,
  Post,
  Put,
  Delete,
  Body,
  Param,
  Query,
  ParseUUIDPipe,
} from '@nestjs/common';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CollectionsService } from './collections.service';
import { CreateCollectionDto } from './dto/collection.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { PaginationDto } from '../../common/dto/pagination.dto';

@ApiTags('collections')
@Controller('collections')
export class CollectionsController {
  constructor(private readonly collectionsService: CollectionsService) {}

  @Get()
  @Public()
  findAll() {
    return this.collectionsService.findAll();
  }

  // The fixed paths must come before ':slug' so 'home' and 'admin' are not read as slugs.
  @Get('home')
  @Public()
  @ApiOperation({ summary: 'Collections shown as strips on the home page, with priced products' })
  findHome() {
    return this.collectionsService.findHome();
  }

  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  findAllAdmin(@Query() pagination: PaginationDto) {
    return this.collectionsService.findAllAdmin(
      pagination.page ?? 1,
      pagination.limit ?? 20,
    );
  }

  @Get('admin/:id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  findOneAdmin(@Param('id', ParseUUIDPipe) id: string) {
    return this.collectionsService.findByIdAdmin(id);
  }

  @Get(':slug')
  @Public()
  findOne(@Param('slug') slug: string) {
    return this.collectionsService.findBySlug(slug);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  create(@Body() dto: CreateCollectionDto) {
    return this.collectionsService.create(dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: Partial<CreateCollectionDto>,
  ) {
    return this.collectionsService.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.collectionsService.remove(id);
  }
}
