# Migrations

اسکیمای دیتابیس **فقط** از طریق migrationها تغییر می‌کند. `synchronize` خاموش است
(در `data-source-options.ts`) و هیچ سرویسی دیگر در `onModuleInit` جدول/سکوئنس نمی‌سازد.

## فایل‌ها

| فایل | نقش |
|---|---|
| `entities.ts` | تنها جای تعریف لیست اینتیتی‌ها — اپ و CLI هر دو از همین می‌خوانند |
| `data-source-options.ts` | تنظیمات اتصال مشترک؛ `synchronize: false` |
| `data-source.ts` | DataSource مخصوص CLI (env را از `.env.local` سپس `.env` می‌خواند) |
| `migrate.ts` | اجراکننده‌ی production (با pg advisory lock) → `dist/database/migrate.js` |
| `migrations/` | خود migrationها، به ترتیب timestamp |
| `seed.ts` | فقط کاربر ادمین برای dev — داده‌ی مرجع اینجا نیست |

مسیر `migrations` با `__dirname` ساخته می‌شود، پس هم زیر ts-node از `src/` کار می‌کند
هم داخل ایمیج از `dist/`.

## دستورها

```bash
npm run migration:generate -- src/database/migrations/AddSomething  # از روی diff اینتیتی‌ها
npm run migration:create   -- src/database/migrations/BackfillX     # خالی، برای data migration
npm run migration:run
npm run migration:revert       # فقط آخرین migration
npm run migration:show
npm run migration:check        # drift: اگر اینتیتی‌ها و DB یکی نباشند exit≠0
npm run seed
```

هدف گرفتن یک دیتابیس دیگر بدون دست‌زدن به `.env` (dotenv متغیرهای موجود را overwrite نمی‌کند):

```bash
DB_HOST=localhost DB_PORT=55432 DB_NAME=scratch npm run migration:run
```

## قواعد

- همیشه `down()` بنویسید. اگر برگشت‌پذیر نیست، دلیلش را کامنت کنید (مثل `BackfillProductCategories`).
- داخل migration از repository/اینتیتی استفاده نکنید — فقط `queryRunner.query` با SQL خام.
  اینتیتی‌ها تغییر می‌کنند و migration قدیمی را می‌شکنند.
- data migration را از schema migration جدا نگه دارید.
- تغییر مخرب را دومرحله‌ای انجام دهید (expand/contract): ستون جدید → backfill → سوییچ کد →
  حذف ستون قدیمی در ریلیز بعدی. مخصوصاً روی `orders`/`payments` که وسط جریان پرداخت نباید بشکنند.
- قبل از commit یک‌بار `npm run migration:check` بزنید تا drift جا نماند.

## تست روی دیتابیس یک‌بارمصرف

```bash
docker run -d --name petshop-mig -e POSTGRES_PASSWORD=postgres \
  -e POSTGRES_DB=mig_fresh -p 55432:5432 docker.arvancloud.ir/postgres:17

export DB_HOST=localhost DB_PORT=55432 DB_USERNAME=postgres DB_PASSWORD=postgres DB_NAME=mig_fresh
npm run migration:run
npm run migration:check   # باید بگوید No changes in database schema were found

docker rm -f petshop-mig
```

## baseline روی دیتابیس موجود

دیتابیسی که قبلاً با `synchronize` ساخته شده جدول‌هایش هست ولی جدول `migrations` را ندارد.
`InitialSchema` نباید واقعاً اجرا شود؛ فقط ثبت می‌شود. دستور SQL آن در `DEPLOY.md` آمده است.
