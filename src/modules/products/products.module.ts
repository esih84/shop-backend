import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductsController } from './products.controller';
import { ProductsService } from './products.service';
import { Product } from './entities/product.entity';
import { ProductImage } from './entities/product-image.entity';
import { ProductAttribute } from './entities/product-attribute.entity';
import { Discount } from './entities/discount.entity';
import { ProductRelatedProduct } from './entities/product-related-product.entity';
import { Category } from '../categories/entities/category.entity';
import { UploadModule } from '../upload/upload.module';
import { StorefrontRevalidateService } from '../../common/services/storefront-revalidate.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Product,
      ProductImage,
      ProductAttribute,
      Discount,
      ProductRelatedProduct,
      Category,
    ]),
    UploadModule,
  ],
  controllers: [ProductsController],
  providers: [ProductsService, StorefrontRevalidateService],
  exports: [ProductsService],
})
export class ProductsModule {}
