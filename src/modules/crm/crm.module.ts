import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Pet } from '../pets/entities/pet.entity';
import { RfmSegment } from './entities/rfm-segment.entity';
import { CrmService } from './crm.service';
import { CrmRecomputeService } from './crm-recompute.service';
import { RfmSegmentsService } from './rfm-segments.service';
import { CrmController } from './crm.controller';

@Module({
  imports: [TypeOrmModule.forFeature([User, Pet, RfmSegment])],
  controllers: [CrmController],
  providers: [CrmService, RfmSegmentsService, CrmRecomputeService],
  exports: [CrmService],
})
export class CrmModule {}
