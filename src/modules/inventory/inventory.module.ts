import { Global, Module } from '@nestjs/common';
import { InventoryController } from './inventory.controller';
import { AccessService } from './access.service';
import { InventoryService } from './inventory.service';
import { InventoryModeService } from './inventory-mode.service';
import { ProductsModule } from '../products/products.module';

@Global()
@Module({imports:[ProductsModule],controllers:[InventoryController],providers:[InventoryService,AccessService,InventoryModeService],exports:[InventoryService,AccessService]})
export class InventoryModule {}
