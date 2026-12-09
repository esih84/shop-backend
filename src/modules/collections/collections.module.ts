import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CollectionsController } from './collections.controller';
import { CollectionsService } from './collections.service';
import { Collection } from './entities/collection.entity';
import { CollectionProduct } from './entities/collection-product.entity';
import { Product } from '../products/entities/product.entity';
import { ProductsModule } from '../products/products.module';
import { StorefrontRevalidateService } from '../../common/services/storefront-revalidate.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([Collection, CollectionProduct, Product]),
    // Card projection and live pricing of the collection's products
    ProductsModule,
  ],
  controllers: [CollectionsController],
  providers: [CollectionsService, StorefrontRevalidateService],
})
export class CollectionsModule {}
