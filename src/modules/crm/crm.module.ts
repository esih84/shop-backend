import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { User } from '../users/entities/user.entity';
import { Pet } from '../pets/entities/pet.entity';
import { RfmSettings } from './entities/rfm-settings.entity';
import { CrmService } from './crm.service';
import { CrmRecomputeService } from './crm-recompute.service';
import { RfmSettingsService } from './rfm-settings.service';
import { CrmController } from './crm.controller';

@Module({
  imports: [TypeOrmModule.forFeature([User, Pet, RfmSettings])],
  controllers: [CrmController],
  providers: [CrmService, RfmSettingsService, CrmRecomputeService],
  exports: [CrmService],
})
export class CrmModule {}
