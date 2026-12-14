import {
  IsString, IsOptional, IsBoolean, IsNumber, IsUUID, IsArray,
  ValidateNested, Min, IsNotEmpty, IsEnum, IsDateString, IsIn, ValidateIf,
} from 'class-validator';
import { Type, Transform } from 'class-transformer';
import { ApiProperty, ApiPropertyOptional, PartialType } from '@nestjs/swagger';
import {
  emptyToUndefined,
  emptyToNull,
  toBoolean,
  toNumber,
  toNullableNumber,
  parseJsonArray,
  parseCsv,
} from '../../../common/transforms';
import { DiscountType } from '../entities/discount.entity';

export class CreateAttributeDto {
  @ApiProperty() @IsString() key: string;
  @ApiProperty() @IsString() value: string;
}

/**
 * Converts attributes from a JSON string (multipart mode) or an array (JSON mode) into
 * real CreateAttributeDto instances. Building class instances is necessary
 * because class-validator validates nested items based on each item's constructor,
 * so a raw object (without metadata) triggers a "key should not exist" error under whitelist.
 * Also, only key/value are kept so extra fields (id/productId) are dropped.
 */
function toAttributeInstances({ value }: { value: unknown }) {
  let arr: unknown = value;
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (trimmed === '') return undefined;
    try {
      arr = JSON.parse(trimmed);
    } catch {
      return value;
    }
  }
  if (!Array.isArray(arr)) return arr;
  return arr.map((item) => {
    const dto = new CreateAttributeDto();
    dto.key = (item as { key?: string })?.key as string;
    dto.value = (item as { value?: string })?.value as string;
    return dto;
  });
}

export class CreateProductDto {
  @ApiProperty() @IsString() name: string;
  @ApiProperty({ description: 'اسلاگ یکتا برای آدرس محصول' })
  @Transform(emptyToUndefined) @IsString() @IsNotEmpty() slug: string;
  // description, sku and brandId: empty string or null clears the value, a missing field keeps it.
  @ApiPropertyOptional({ nullable: true })
  @IsOptional() @Transform(emptyToNull) @IsString() description?: string | null;
  @ApiProperty() @Transform(toNumber) @IsNumber() @Min(0) basePrice: number;
  @ApiPropertyOptional({
    description:
      'قیمت خرید (بهای تمام‌شده) — اختیاری؛ خالی یعنی نامشخص. فقط در پنل ادمین دیده می‌شود.',
    nullable: true,
  })
  @IsOptional()
  @Transform(toNullableNumber)
  @ValidateIf((_, value) => value !== null)
  @IsNumber()
  @Min(0)
  purchasePrice?: number | null;
  @ApiPropertyOptional({ description: 'موجودی انبار' })
  @IsOptional() @Transform(toNumber) @IsNumber() @Min(0) stock?: number;
  @ApiPropertyOptional({ description: 'کد محصول (اختیاری، یکتا)', nullable: true })
  @IsOptional() @Transform(emptyToNull) @IsString() sku?: string | null;
  @ApiPropertyOptional({ description: 'دسته‌ی اصلی (اختیاری؛ اگر خالی باشد اولین عضو categoryIds)' })
  @IsOptional() @Transform(emptyToUndefined) @IsUUID() categoryId?: string;

  @ApiPropertyOptional({ description: 'برند محصول (اختیاری)', nullable: true })
  @IsOptional() @Transform(emptyToNull) @IsUUID() brandId?: string | null;

  @ApiPropertyOptional({
    type: [String],
    description: 'دسته‌های محصول (چند‌مقداری). در حالت multipart رشته‌ی JSON.',
  })
  @IsOptional()
  @Transform(parseJsonArray)
  @IsArray()
  @IsUUID('all', { each: true })
  categoryIds?: string[];

  @ApiPropertyOptional({
    type: [String],
    description:
      'محصولات مرتبط («خرید رو کامل‌تر کن») — ترتیب آرایه همان ترتیب نمایش است. در حالت multipart رشته‌ی JSON.',
  })
  @IsOptional()
  @Transform(parseJsonArray)
  @IsArray()
  @IsUUID('all', { each: true })
  relatedProductIds?: string[];

  @ApiPropertyOptional() @IsOptional() @Transform(toBoolean) @IsBoolean() isActive?: boolean;

  @ApiPropertyOptional({ description: 'ترتیب نمایش (عدد بزرگ‌تر = بالاتر)' })
  @IsOptional() @Transform(toNumber) @IsNumber() displayOrder?: number;

  @ApiPropertyOptional({ type: [CreateAttributeDto], description: 'در حالت multipart به‌صورت رشته‌ی JSON ارسال شود' })
  @IsOptional()
  @Transform(toAttributeInstances)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateAttributeDto)
  attributes?: CreateAttributeDto[];

  @ApiPropertyOptional({
    type: 'array',
    items: { type: 'string', format: 'binary' },
    description: 'تصاویر محصول — هنگام ساخت/ویرایش آپلود می‌شوند (اولین تصویر، تصویر اصلی)',
  })
  @IsOptional()
  images?: any;
}

/**
 * For editing: all fields become optional so a partial submission is allowed.
 * Any field not sent keeps the product's previous value (in the service).
 */
export class UpdateProductDto extends PartialType(CreateProductDto) {
  // attributes is redefined explicitly because PartialType does not correctly
  // carry over the @Type(() => CreateAttributeDto) decorator for nested items, and
  // as a result, with whitelist/forbidNonWhitelisted, a "key should not exist" error
  // occurs for each attribute.
  @ApiPropertyOptional({
    type: [CreateAttributeDto],
    description: 'در حالت multipart به‌صورت رشته‌ی JSON ارسال شود',
  })
  @IsOptional()
  @Transform(toAttributeInstances)
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CreateAttributeDto)
  attributes?: CreateAttributeDto[];
}

export class ReorderImagesDto {
  @ApiProperty({
    type: [String],
    description: 'شناسه‌ی تصاویر به ترتیب دلخواه (اولین تصویر، تصویر اصلی)',
  })
  @IsArray()
  @IsUUID('all', { each: true })
  imageIds: string[];
}

export class CreateDiscountDto {
  @ApiProperty({ enum: DiscountType, description: 'درصدی یا مبلغ ثابت' })
  @IsEnum(DiscountType)
  type: DiscountType;

  @ApiProperty({ description: 'مقدار تخفیف (درصد یا تومان)' })
  @Transform(toNumber)
  @IsNumber()
  @Min(0)
  value: number;

  @ApiProperty({ description: 'تاریخ شروع (ISO)' })
  @IsDateString()
  startDate: string;

  @ApiProperty({ description: 'تاریخ پایان (ISO)' })
  @IsDateString()
  endDate: string;

  @ApiPropertyOptional({ default: true })
  @IsOptional()
  @Transform(toBoolean)
  @IsBoolean()
  isActive?: boolean;
}

export class FilterProductsDto {
  @ApiPropertyOptional({ description: 'فیلتر بر اساس شناسه‌ی دسته (تکی)' })
  @IsOptional() @IsUUID() categoryId?: string;

  @ApiPropertyOptional({ description: 'فیلتر بر اساس slug دسته (تکی؛ شامل زیردسته‌ها)' })
  @IsOptional() @IsString() categorySlug?: string;

  @ApiPropertyOptional({ description: 'فیلتر چند دسته با شناسه (CSV یا آرایه)' })
  @IsOptional() @Transform(parseCsv) @IsArray() @IsUUID('all', { each: true })
  categoryIds?: string[];

  @ApiPropertyOptional({ description: 'فیلتر چند دسته با slug (CSV یا آرایه)' })
  @IsOptional() @Transform(parseCsv) @IsArray() @IsString({ each: true })
  categorySlugs?: string[];

  @ApiPropertyOptional({ description: 'فیلتر بر اساس شناسه‌ی برند (تکی)' })
  @IsOptional() @IsUUID() brandId?: string;

  @ApiPropertyOptional({ description: 'فیلتر بر اساس slug برند (تکی)' })
  @IsOptional() @IsString() brandSlug?: string;

  @ApiPropertyOptional({ description: 'فیلتر چند برند با شناسه (CSV یا آرایه)' })
  @IsOptional() @Transform(parseCsv) @IsArray() @IsUUID('all', { each: true })
  brandIds?: string[];

  @ApiPropertyOptional({ description: 'فیلتر چند برند با slug (CSV یا آرایه)' })
  @IsOptional() @Transform(parseCsv) @IsArray() @IsString({ each: true })
  brandSlugs?: string[];

  @ApiPropertyOptional({ description: 'حداقل قیمت' })
  @IsOptional() @Transform(toNumber) @IsNumber() minPrice?: number;

  @ApiPropertyOptional({ description: 'حداکثر قیمت' })
  @IsOptional() @Transform(toNumber) @IsNumber() maxPrice?: number;

  @ApiPropertyOptional({ description: 'جست‌وجو در نام/توضیحات/کد محصول/اسلاگ' })
  @IsOptional() @IsString() search?: string;

  @ApiPropertyOptional({ description: 'فقط کالاهای موجود' })
  @IsOptional() @Transform(toBoolean) @IsBoolean() inStock?: boolean;

  @ApiPropertyOptional({ enum: ['in_stock', 'out_of_stock', 'low_stock'], description: 'وضعیت موجودی' })
  @IsOptional() @IsIn(['in_stock', 'out_of_stock', 'low_stock'])
  stockStatus?: 'in_stock' | 'out_of_stock' | 'low_stock';

  @ApiPropertyOptional({ description: 'فقط محصولات دارای تخفیف فعال (true) یا بدون تخفیف (false)' })
  @IsOptional() @Transform(toBoolean) @IsBoolean() hasDiscount?: boolean;

  @ApiPropertyOptional({ description: 'فیلتر بر اساس فعال/غیرفعال (ادمین)' })
  @IsOptional() @Transform(toBoolean) @IsBoolean() isActive?: boolean;

  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsNumber() page?: number;
  @ApiPropertyOptional() @IsOptional() @Transform(toNumber) @IsNumber() limit?: number;

  @ApiPropertyOptional({ description: 'createdAt | basePrice | name | displayOrder', default: 'displayOrder' })
  @IsOptional() @IsString() sortBy?: string;

  @ApiPropertyOptional({ enum: ['ASC', 'DESC'], default: 'DESC' })
  @IsOptional() @IsString() sortOrder?: 'ASC' | 'DESC';
}
