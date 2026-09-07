import { Body, Controller, Get, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SettingsService } from "./settings.service";
import { ResetSettingsDto, UpdateSettingsDto } from "./dto/settings.dto";
import { Roles, Role } from "../../common/decorators/roles.decorator";
import { Public } from "../../common/decorators/public.decorator";

@ApiTags("settings")
@Controller("settings")
export class SettingsController {
  constructor(private readonly settingsService: SettingsService) {}

  // Specific routes must be declared before the bare '/settings' route.
  @Get("admin")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "فهرست فیلدها به‌همراه مقدار فعلی — فرم پنل از روی همین ساخته می‌شود",
  })
  getForAdmin() {
    return this.settingsService.getForAdmin();
  }

  @Get()
  @Public()
  @ApiOperation({ summary: "تنظیمات عمومی سایت (گروه‌بندی‌شده) برای فروشگاه" })
  getPublic() {
    return this.settingsService.getPublic();
  }

  @Put()
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "ذخیره‌ی تنظیمات (ادمین)" })
  update(@Body() dto: UpdateSettingsDto) {
    return this.settingsService.update(dto);
  }

  @Post("reset")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "بازگرداندن تنظیمات به مقدار پیش‌فرض (ادمین) — بدون کلید یعنی همه",
  })
  reset(@Body() dto: ResetSettingsDto) {
    return this.settingsService.reset(dto?.keys);
  }
}
