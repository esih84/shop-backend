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
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { BlogCategoriesService } from './blog-categories.service';
import { BlogsService } from './blogs.service';
import { CreateBlogCategoryDto, UpdateBlogCategoryDto } from './dto/blog.dto';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';

@ApiTags('blog-categories')
@Controller('blog-categories')
export class BlogCategoriesController {
  constructor(private readonly categoriesService: BlogCategoriesService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Active blog categories' })
  findActive() {
    return this.categoriesService.findActive();
  }

  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'All blog categories incl. inactive (admin)' })
  findAll() {
    return this.categoriesService.findAll();
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  create(@Body() dto: CreateBlogCategoryDto) {
    return this.categoriesService.create(dto);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateBlogCategoryDto,
  ) {
    return this.categoriesService.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.categoriesService.remove(id);
  }
}

@ApiTags('blog-tags')
@Controller('blog-tags')
export class BlogTagsController {
  constructor(private readonly blogsService: BlogsService) {}

  @Get()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Tag suggestions for the editor (admin)' })
  search(@Query('search') search?: string) {
    return this.blogsService.searchTags(search);
  }
}
