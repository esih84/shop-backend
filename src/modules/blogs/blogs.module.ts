import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { JwtModule } from '@nestjs/jwt';
import { BlogsController } from './blogs.controller';
import {
  BlogCategoriesController,
  BlogTagsController,
} from './blog-categories.controller';
import { BlogsService } from './blogs.service';
import { BlogCategoriesService } from './blog-categories.service';
import { Blog } from './entities/blog.entity';
import { BlogCategory } from './entities/blog-category.entity';
import { BlogTag } from './entities/blog-tag.entity';
import { StorefrontRevalidateService } from '../../common/services/storefront-revalidate.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Blog, BlogCategory, BlogTag]),
    // Secrets are passed per call (preview tokens use their own derived secret).
    JwtModule.register({}),
  ],
  controllers: [BlogsController, BlogCategoriesController, BlogTagsController],
  providers: [BlogsService, BlogCategoriesService, StorefrontRevalidateService],
})
export class BlogsModule {}
