import { Patch, ConflictException } from "@nestjs/common";
import { InventoryService } from "../inventory/inventory.service";
import { SelectWarehouseDto } from "../inventory/inventory.dto";
import { Controller, Get, Post, Put, Delete, Body, Param } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation } from '@nestjs/swagger';
import { CartService } from './cart.service';
import {
  AddCartItemDto,
  UpdateCartItemDto,
  MergeCartDto,
  ValidateCartDto,
} from './dto/cart.dto';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { User } from '../users/entities/user.entity';

@ApiTags('cart')
@ApiBearerAuth('access-token')
@Controller('cart')
export class CartController {
  constructor(private readonly cartService: CartService,private readonly inventory:InventoryService) {}

  @Patch('warehouse')
  async choose(@CurrentUser() user:User,@Body() dto:SelectWarehouseDto) {
    const cart=await this.cartService.getCheckoutSnapshot(user.id);
    const result=await this.inventory.availability(cart?.items ?? []);
    if (!result.warehouses.some(w=>w.id===dto.warehouseId && w.eligible)) throw new ConflictException('CANNOT_FULFILL_CART');
    return this.cartService.selectWarehouse(user.id,dto.warehouseId);
  }
  @Get()
  @ApiOperation({ summary: 'Get user cart' })
  getCart(@CurrentUser() user: User) {
    return this.cartService.getOrCreateCart(user.id);
  }

  @Post('items')
  @ApiOperation({ summary: 'Add item to cart' })
  addItem(@CurrentUser() user: User, @Body() dto: AddCartItemDto) {
    return this.cartService.addItem(user, dto);
  }

  @Public()
  @Post('validate')
  @ApiOperation({
    summary: 'Check cart lines against live stock/availability (works for guests)',
  })
  validate(@Body() dto: ValidateCartDto) {
    return this.cartService.validateItems(dto);
  }

  @Post('merge')
  @ApiOperation({ summary: 'Merge guest cart items into the server cart (bulk)' })
  merge(@CurrentUser() user: User, @Body() dto: MergeCartDto) {
    return this.cartService.mergeItems(user, dto);
  }

  @Put('items/:id')
  @ApiOperation({ summary: 'Update cart item quantity' })
  updateItem(
    @CurrentUser() user: User,
    @Param('id') id: string,
    @Body() dto: UpdateCartItemDto,
  ) {
    return this.cartService.updateItem(user, id, dto);
  }

  @Delete('items/:id')
  @ApiOperation({ summary: 'Remove cart item' })
  removeItem(@CurrentUser() user: User, @Param('id') id: string) {
    return this.cartService.removeItem(user, id);
  }

  @Delete()
  @ApiOperation({ summary: 'Clear cart' })
  clearCart(@CurrentUser() user: User) {
    return this.cartService.clearCart(user.id);
  }
}
