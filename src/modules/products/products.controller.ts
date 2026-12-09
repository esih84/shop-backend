import { RequirePermission } from "../inventory/access.service";
import { CurrentUser as InventoryActor } from "../../common/decorators/current-user.decorator";
import { User as ProductActor } from "../users/entities/user.entity";
import { ForbiddenException as ProductForbidden } from "@nestjs/common";
import {
  Controller,
  Get,
  Post,
  Put,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  UseInterceptors,
  UploadedFile,
  UploadedFiles,
} from "@nestjs/common";
import { FileInterceptor, FilesInterceptor } from "@nestjs/platform-express";
import { memoryStorage } from "multer";
import { excelFileValidationPipe } from "./excel-file.validation";
import {
  ApiBearerAuth,
  ApiTags,
  ApiOperation,
  ApiConsumes,
} from "@nestjs/swagger";
import { ProductsService } from "./products.service";
import { BulkProductsDto } from "./dto/bulk-products.dto";
import {
  CreateProductDto,
  UpdateProductDto,
  FilterProductsDto,
  ReorderImagesDto,
  CreateDiscountDto,
} from "./dto/product.dto";
import { Roles, Role } from "../../common/decorators/roles.decorator";
import { Public } from "../../common/decorators/public.decorator";

const productImages = FilesInterceptor("images", 10, {
  storage: memoryStorage(),
});

@ApiTags("products")
@Controller("products")
export class ProductsController {
  constructor(private readonly productsService: ProductsService) {}

  @Get()
  @Public()
  @ApiOperation({ summary: "List products with filtering and pagination" })
  findAll(@Query() filter: FilterProductsDto) {
    return this.productsService.findAll(filter);
  }

  @Get("discounted")
  @Public()
  @ApiOperation({
    summary: "List products that currently have an active discount (offers)",
  })
  findDiscounted(@Query() filter: FilterProductsDto) {
    return this.productsService.findDiscounted(filter);
  }

  // Declared before the `:slug` route below, which would otherwise swallow "suggest".
  @Get("suggest")
  @Public()
  @ApiOperation({
    summary: "Autocomplete for the header search: products, categories, brands",
  })
  suggest(@Query("q") q?: string, @Query("limit") limit?: string) {
    return this.productsService.suggest(q ?? "", Number(limit) || 6);
  }

  @Get("admin/all")
  @RequirePermission("products.read")
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "List all products including inactive (admin)",
  })
  findAllAdmin(@Query() filter: FilterProductsDto) {
    return this.productsService.findAll(filter, true);
  }

  @Get("admin/ids")
  @RequirePermission("products.read")
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "شناسه‌ی همه‌ی محصولات یک فیلتر — برای انتخاب گروهی (admin)",
    description:
      'پشتیبان «انتخاب همه‌ی نتایج» در جدول محصولات: همان فیلترهای admin/all را می‌گیرد و شناسه‌ها را بدون صفحه‌بندی برمی‌گرداند.',
  })
  listIdsAdmin(@Query() filter: FilterProductsDto) {
    return this.productsService.listIds(filter);
  }

  @Post("admin/bulk")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "اعمال گروهی یک عملیات روی چند محصول (admin)",
    description:
      'موجودی، فعال/غیرفعال، دسته‌بندی، برند، تخفیف یا حذف. شناسه‌های نامعتبر در skipped برمی‌گردند و بقیه‌ی دسته انجام می‌شود.',
  })
  bulkUpdate(@Body() dto: BulkProductsDto) {
    return this.productsService.bulkUpdate(dto);
  }

  @Get("admin/:id")
  @RequirePermission("products.read")
  @ApiBearerAuth("access-token")
  @ApiOperation({
    summary: "Get a single product by id including inactive (admin)",
  })
  findOneAdmin(@Param("id") id: string) {
    return this.productsService.findByIdAdmin(id);
  }

  @Post("import")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiConsumes("multipart/form-data")
  @ApiOperation({
    summary: "ورود گروهی محصولات از فایل اکسل (admin)",
  })
  @UseInterceptors(FileInterceptor("file", { storage: memoryStorage() }))
  importFromExcel(
    @UploadedFile(excelFileValidationPipe) file: Express.Multer.File,
  ) {
    return this.productsService.importFromExcel(file.buffer);
  }

  @Get(":id/related")
  @Public()
  @ApiOperation({
    summary: "محصولات مرتبطِ دست‌چین‌شده‌ی یک محصول، به ترتیب تعیین‌شده توسط ادمین",
  })
  findRelated(@Param("id") id: string, @Query("limit") limit?: string) {
    const parsed = Number(limit);
    return this.productsService.findRelated(
      id,
      Number.isFinite(parsed) && parsed > 0 ? parsed : undefined,
    );
  }

  @Get(":slug")
  @Public()
  @ApiOperation({ summary: "Get product details by slug" })
  findBySlug(@Param("slug") slug: string) {
    return this.productsService.findBySlug(slug);
  }

  @Post()
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiConsumes("multipart/form-data", "application/json")
  @ApiOperation({ summary: "Create product (admin) — با آپلود تصاویر" })
  @UseInterceptors(productImages)
  create(
    @Body() dto: CreateProductDto,
    @UploadedFiles() images?: Express.Multer.File[],
  ) {
    console.log(images);
    return this.productsService.create(dto, images);
  }

  @Put(":id")
  @RequirePermission("products.edit")
  @ApiBearerAuth("access-token")
  @ApiConsumes("multipart/form-data", "application/json")
  @ApiOperation({ summary: "Update product (admin) — با آپلود تصاویر" })
  @UseInterceptors(productImages)
  update(
    @Param("id") id: string,
    @Body() dto: UpdateProductDto,
    @InventoryActor() actor: ProductActor,
    @UploadedFiles() images?: Express.Multer.File[],
  ) {
    console.log(images);

    if (actor.role !== Role.ADMIN && dto.stock !== undefined) throw new ProductForbidden();
    return this.productsService.update(id, dto, images);
  }

  @Patch(":id/images/reorder")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Reorder product images (admin)" })
  reorderImages(@Param("id") id: string, @Body() dto: ReorderImagesDto) {
    return this.productsService.reorderImages(id, dto.imageIds);
  }

  @Delete(":id/images/:imageId")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Delete a single product image (admin)" })
  deleteImage(@Param("id") id: string, @Param("imageId") imageId: string) {
    return this.productsService.deleteImage(id, imageId);
  }

  @Post(":id/discounts")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Add a discount to a product (admin)" })
  addDiscount(@Param("id") id: string, @Body() dto: CreateDiscountDto) {
    return this.productsService.addDiscount(id, dto);
  }

  @Delete(":id/discounts/:discountId")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Remove a discount from a product (admin)" })
  removeDiscount(
    @Param("id") id: string,
    @Param("discountId") discountId: string,
  ) {
    return this.productsService.removeDiscount(id, discountId);
  }

  @Delete(":id")
  @Roles(Role.ADMIN)
  @ApiBearerAuth("access-token")
  @ApiOperation({ summary: "Delete product (admin)" })
  remove(@Param("id") id: string) {
    return this.productsService.remove(id);
  }
}
