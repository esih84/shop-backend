import { Body, Controller, Get, Post, Put } from "@nestjs/common";
import { ApiBearerAuth, ApiOperation, ApiTags } from "@nestjs/swagger";
import { SettingsService } from "./settings.service";
import { ResetSettingsDto, UpdateSettingsDto } from "./dto/settings.dto";
import { Roles, Role } from "../../common/decorators/roles.decorator";
import { Public } from "../../common/decorators/public.decorator";
import { ConfigService } from "@nestjs/config";

@ApiTags("settings")
@Controller("settings")
export class SettingsController {
  constructor(
    private readonly settingsService: SettingsService,
    private readonly config: ConfigService,
  ) {}

  // Specific routes must be declared before the bare '/settings' route.

  /**
   * Deployment values the dashboard needs at runtime, read from the backend's own env so the
   * dashboard image carries none of them. Not editable on purpose: FRONTEND_URL is also where
   * the payment gateway sends customers back, so it must not be changeable from the panel.
   */
  @Get("admin/runtime")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Storefront address and other deployment values for the dashboard" })
  getRuntime(): { storefrontUrl: string | null } {
    return { storefrontUrl: publicOrigin(this.config.get<string>("app.frontendUrl")) };
  }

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

/** `https://petmeal.ir/` → `https://petmeal.ir`; anything that is not an http(s) URL → null. */
function publicOrigin(value?: string): string | null {
  if (!value) return null;
  try {
    const url = new URL(value.trim());
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    return url.origin;
  } catch {
    return null;
  }
}
