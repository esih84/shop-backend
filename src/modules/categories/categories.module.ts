import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CategoriesController } from './categories.controller';
import { CategoriesService } from './categories.service';
import { Category } from './entities/category.entity';
import { UploadModule } from '../upload/upload.module';
import { StorefrontRevalidateService } from '../../common/services/storefront-revalidate.service';

@Module({
  imports: [TypeOrmModule.forFeature([Category]), UploadModule],
  controllers: [CategoriesController],
  providers: [CategoriesService, StorefrontRevalidateService],
  exports: [CategoriesService],
})
export class CategoriesModule {}
