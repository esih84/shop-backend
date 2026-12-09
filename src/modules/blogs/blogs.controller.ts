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
import { BlogsService } from './blogs.service';
import { BlogListQueryDto, CreateBlogDto, UpdateBlogDto } from './dto/blog.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles, Role } from '../../common/decorators/roles.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { User } from '../users/entities/user.entity';
import { PaginationDto } from '../../common/dto/pagination.dto';

@ApiTags('blogs')
@Controller('blogs')
export class BlogsController {
  constructor(private readonly blogsService: BlogsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: 'Published blogs, filterable by category/tag slug' })
  findAll(@Query() query: BlogListQueryDto) {
    return this.blogsService.findAll(query);
  }

  // The fixed paths below must come before ':slug' so they are not read as a slug.
  @Get('admin/all')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'List all blogs incl. drafts (admin)' })
  findAllAdmin(@Query() pagination: PaginationDto) {
    return this.blogsService.findAllAdmin(
      pagination.page ?? 1,
      pagination.limit ?? 20,
    );
  }

  @Get('admin/:id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'One blog with category/tags, any state (admin editor)' })
  findOneAdmin(@Param('id', ParseUUIDPipe) id: string) {
    return this.blogsService.findByIdAdmin(id);
  }

  @Get('preview/:token')
  @Public()
  @ApiOperation({ summary: 'Blog by a short-lived preview token (drafts included)' })
  findPreview(@Param('token') token: string) {
    return this.blogsService.findByPreviewToken(token);
  }

  @Get(':slug')
  @Public()
  findOne(@Param('slug') slug: string) {
    return this.blogsService.findBySlug(slug);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  create(@CurrentUser() user: User, @Body() dto: CreateBlogDto) {
    return this.blogsService.create(user, dto);
  }

  @Post(':id/preview-token')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  @ApiOperation({ summary: 'Issue a 30-minute storefront preview token (admin)' })
  createPreviewToken(@Param('id', ParseUUIDPipe) id: string) {
    return this.blogsService.createPreviewToken(id);
  }

  @Put(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  update(@Param('id', ParseUUIDPipe) id: string, @Body() dto: UpdateBlogDto) {
    return this.blogsService.update(id, dto);
  }

  @Delete(':id')
  @Roles(Role.ADMIN)
  @ApiBearerAuth('access-token')
  remove(@Param('id', ParseUUIDPipe) id: string) {
    return this.blogsService.remove(id);
  }
}
