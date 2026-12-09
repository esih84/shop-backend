import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Pet } from '../pets/entities/pet.entity';
import { RfmSegment } from './entities/rfm-segment.entity';
import { CustomerTag } from './entities/customer-tag.entity';
import { CrmService } from './crm.service';
import { CrmRecomputeService } from './crm-recompute.service';
import { RfmSegmentsService } from './rfm-segments.service';
import { CustomerTagsService } from './customer-tags.service';
import { CrmController } from './crm.controller';
import { AcquisitionChannelListener } from './acquisition-channel.listener';

@Module({
  imports: [TypeOrmModule.forFeature([User, Pet, RfmSegment, CustomerTag])],
  controllers: [CrmController],
  providers: [
    CrmService,
    RfmSegmentsService,
    CustomerTagsService,
    CrmRecomputeService,
    AcquisitionChannelListener,
  ],
  exports: [CrmService, CustomerTagsService],
})
export class CrmModule {}
