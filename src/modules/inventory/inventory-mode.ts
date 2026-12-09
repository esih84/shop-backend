import { ConflictException } from '@nestjs/common';
export const inventoryEnabled = () => process.env.WAREHOUSE_INVENTORY_ENABLED === 'true';
export function rejectAggregateStock(stock: unknown) {
  if (stock !== undefined && inventoryEnabled()) throw new ConflictException('WAREHOUSE_REQUIRED_FOR_STOCK');
}
