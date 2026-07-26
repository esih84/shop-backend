import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CancellationReasonsController } from './cancellation-reasons.controller';
import { CancellationReasonsService } from './cancellation-reasons.service';
import { CancellationReason } from './entities/cancellation-reason.entity';
import { Order } from '../orders/entities/order.entity';

@Module({
  imports: [TypeOrmModule.forFeature([CancellationReason, Order])],
  controllers: [CancellationReasonsController],
  providers: [CancellationReasonsService],
  exports: [CancellationReasonsService],
})
export class CancellationReasonsModule {}
