import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { IntegrationsController } from "./integrations.controller";
import { IntegrationsService } from "./integrations.service";
import { Integration } from "./entities/integration.entity";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

@Module({
  imports: [TypeOrmModule.forFeature([Integration])],
  controllers: [IntegrationsController],
  providers: [IntegrationsService, StorefrontRevalidateService],
  exports: [IntegrationsService],
})
export class IntegrationsModule {}
