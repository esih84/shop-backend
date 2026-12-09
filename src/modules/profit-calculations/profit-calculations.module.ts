import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProfitCalculation } from './entities/profit-calculation.entity';
import { ProfitCalculationsService } from './profit-calculations.service';
import { ProfitCalculationsController } from './profit-calculations.controller';

@Module({
  imports: [TypeOrmModule.forFeature([ProfitCalculation])],
  controllers: [ProfitCalculationsController],
  providers: [ProfitCalculationsService],
})
export class ProfitCalculationsModule {}
