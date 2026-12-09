import { BadRequestException, CanActivate, ExecutionContext, ForbiddenException, Injectable, NotFoundException, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { DataSource, EntityManager } from 'typeorm';
import { Role } from '../../common/decorators/roles.decorator';
import { User } from '../users/entities/user.entity';
import { UserPermissionGrant, Warehouse } from './inventory.entities';

export const permissions = ['products.read','products.edit','orders.read','fulfillment.read','fulfillment.ship','inventory.read','inventory.adjust','inventory.transfer'] as const;
export type Permission = typeof permissions[number];
export const RequirePermission = (p: Permission) => SetMetadata('inventory.permission', p);

@Injectable()
export class AccessService {
  constructor(private readonly db: DataSource) {}
  async scope(user: User, permission: Permission): Promise<string[] | null> {
    if (user.role === Role.ADMIN) return null;
    if (user.role !== Role.STAFF) return [];
    const rows = await this.db.manager.findBy(UserPermissionGrant, {userId:user.id, permission});
    return rows.some(r => r.warehouseId === null) ? null : rows.map(r => r.warehouseId!);
  }
  async require(user: User, permission: Permission, warehouseId?: string) {
    const ids = await this.scope(user,permission);
    if (ids !== null && (warehouseId ? !ids.includes(warehouseId) : !ids.length)) throw new ForbiddenException();
  }
  async replace(userId: string, grants: {permission: Permission; warehouseId?:string}[]) {
    return this.db.transaction(async m => {
      const user = await m.findOne(User,{where:{id:userId},lock:{mode:'pessimistic_write'}});
      if (!user || user.role !== Role.STAFF) throw new BadRequestException('STAFF_ACCOUNT_REQUIRED');
      const unique = new Map<string, Partial<UserPermissionGrant>>();
      for (const grant of grants) {
        const w = grant.warehouseId ?? null;
        const product = grant.permission.startsWith('products.');
        if ((product && w) || (!product && grant.permission !== 'orders.read' && !w)) throw new BadRequestException('INVALID_PERMISSION_SCOPE');
        if (w && !await m.existsBy(Warehouse,{id:w})) throw new NotFoundException('WAREHOUSE_NOT_FOUND');
        unique.set(grant.permission + ':' + w,{userId,permission:grant.permission,warehouseId:w});
      }
      await m.delete(UserPermissionGrant,{userId});
      if (unique.size) await m.save(UserPermissionGrant,[...unique.values()]);
      return m.findBy(UserPermissionGrant,{userId});
    });
  }
}
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(private readonly reflector: Reflector,private readonly access: AccessService) {}
  async canActivate(ctx: ExecutionContext) {
    const permission = this.reflector.getAllAndOverride<Permission>('inventory.permission',[ctx.getHandler(),ctx.getClass()]);
    if (!permission) return true;
    const req = ctx.switchToHttp().getRequest();
    await this.access.require(req.user,permission,req.params.w);
    return true;
  }
}
