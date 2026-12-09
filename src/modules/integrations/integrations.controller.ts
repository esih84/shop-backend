import {
  Body,
  Controller,
  Get,
  Param,
  Post,
  Put,
  UploadedFile,
  UseInterceptors,
} from "@nestjs/common";
import { FileInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiTags,
} from "@nestjs/swagger";
import {
  IntegrationsService,
  VERIFICATION_FILE_MAX_BYTES,
} from "./integrations.service";
import { UpdateIntegrationDto } from "./dto/integrations.dto";
import { Roles, Role } from "../../common/decorators/roles.decorator";
import { Public } from "../../common/decorators/public.decorator";

@ApiTags("integrations")
@Controller("integrations")
export class IntegrationsController {
  constructor(private readonly integrationsService: IntegrationsService) {}

  // Specific routes must be declared before the bare '/integrations' route.
  @Get("admin/:key")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary:
      "یک سرویس جانبی برای تب خودش در پنل: تعریف، مقدارهای ذخیره‌شده و منبع هر مقدار (پنل/.env)",
  })
  getForAdmin(@Param("key") key: string) {
    return this.integrationsService.getForAdmin(key);
  }

  @Get("verification-files")
  @Public()
  @ApiOperation({
    summary:
      "فایل‌های تأیید مالکیت دامنه (اینماد، زرین‌پال...) که فروشگاه در ریشه‌ی سایت سرو می‌کند",
  })
  getVerificationFiles() {
    return this.integrationsService.getVerificationFiles();
  }

  @Get()
  @Public()
  @ApiOperation({
    summary: "سرویس‌های فعال و فقط فیلدهای عمومی‌شان، برای فروشگاه",
  })
  getPublic() {
    return this.integrationsService.getPublic();
  }

  @Put(":key")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "ذخیره‌ی وضعیت و فیلدهای یک سرویس (ادمین)" })
  update(@Param("key") key: string, @Body() dto: UpdateIntegrationDto) {
    return this.integrationsService.update(key, dto);
  }

  @Post(":key/files/:field")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "آپلود فایل تأیید مالکیت دامنه برای یک سرویس (ادمین)",
  })
  @ApiConsumes("multipart/form-data")
  @ApiBody({
    schema: {
      type: "object",
      properties: { file: { type: "string", format: "binary" } },
    },
  })
  @UseInterceptors(
    FileInterceptor("file", {
      storage: memoryStorage(),
      // A hard cap against abuse; the service rejects anything over the real limit
      // with a readable message (multer's own error is a bare "File too large").
      limits: { fileSize: VERIFICATION_FILE_MAX_BYTES * 16 },
    }),
  )
  uploadFile(
    @Param("key") key: string,
    @Param("field") field: string,
    @UploadedFile() file: Express.Multer.File | undefined,
  ) {
    return this.integrationsService.uploadFile(key, field, file);
  }
}
