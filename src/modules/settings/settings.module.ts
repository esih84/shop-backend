import { Module } from "@nestjs/common";
import { TypeOrmModule } from "@nestjs/typeorm";
import { SettingsController } from "./settings.controller";
import { SettingsService } from "./settings.service";
import { SiteSetting } from "./entities/site-setting.entity";
import { StorefrontRevalidateService } from "../../common/services/storefront-revalidate.service";

@Module({
  imports: [TypeOrmModule.forFeature([SiteSetting])],
  controllers: [SettingsController],
  providers: [SettingsService, StorefrontRevalidateService],
  exports: [SettingsService],
})
export class SettingsModule {}
