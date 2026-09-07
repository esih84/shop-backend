/**
 * The catalogue of every editable site setting.
 *
 * This registry — not the database — is the source of truth for which settings
 * exist, what they are called in the panel, and what their fallback value is.
 * The `site_settings` table only stores the values the admin actually
 * overrode, so adding a setting is a one-line change here with no migration and
 * no risk of the storefront rendering an empty string.
 *
 * Keys are dotted (`group.name`); the public endpoint nests them back into an
 * object so the storefront reads `settings.home.productsTitle`.
 */

export type SettingType =
  | "text"
  | "color"
  | "textarea"
  | "url"
  | "image"
  | "phone"
  | "email"
  | "number"
  | "boolean"
  | "links";

/** One row of a `links` field — a label and where it points. */
export interface SettingLink {
  label: string;
  href: string;
}

export type SettingValue = string | number | boolean | SettingLink[];

export interface SettingField {
  key: string;
  label: string;
  type: SettingType;
  default: SettingValue;
  /** Explanation shown under the field in the panel. */
  help?: string;
  placeholder?: string;
}

export interface SettingGroup {
  key: string;
  label: string;
  description?: string;
  fields: SettingField[];
}

export const SETTING_GROUPS: SettingGroup[] = [
  {
    key: "brand",
    label: "هویت سایت",
    description:
      "نام، شعار و لوگویی که در هدر، فوتر و عنوان صفحه‌ها دیده می‌شود. دامنه‌ی سایت اینجا نیست — آن پیکربندی استقرار است.",
    fields: [
      {
        key: "brand.name",
        label: "نام فارسی سایت",
        type: "text",
        default: "پت میل",
        placeholder: "پت میل",
      },
      {
        key: "brand.nameEn",
        label: "نام لاتین سایت",
        type: "text",
        default: "Petmeal",
        help: "در کپی‌رایت فوتر و متادیتای انگلیسی استفاده می‌شود.",
      },
      {
        key: "brand.tagline",
        label: "شعار سایت",
        type: "text",
        default: "هر چیزی که حیوون خونگیت لازم داره",
      },
      {
        key: "brand.description",
        label: "توضیح کوتاه سایت",
        type: "textarea",
        default:
          "فروشگاه آنلاین لوازم و غذای حیوانات خانگی — غذا، اسباب‌بازی و لوازم نگهداری برای سگ، گربه و دوستان کوچولوت.",
        help: "برای متا دیسکریپشن و فوتر استفاده می‌شود.",
      },
      {
        key: "brand.logoUrl",
        label: "لوگوی سایت",
        type: "image",
        default: "/logo.png",
        help: "در هدر و فوتر فروشگاه نمایش داده می‌شود.",
      },
    ],
  },
  {
    key: "theme",
    label: "رنگ‌بندی",
    description:
      "دو رنگ برند. بقیه‌ی رنگ‌های سایت — پس‌زمینه، حاشیه‌ها و رنگ متنِ روی دکمه‌ها — خودکار از همین دو ساخته می‌شوند، پس ترکیب ناخوانا پیش نمی‌آید. حالت تاریک هم خودکار تنظیم می‌شود.",
    fields: [
      {
        key: "theme.primary",
        label: "رنگ اصلی",
        type: "color",
        default: "#F8BE12",
        help: "رنگ شاخص برند: دکمه‌های اصلی، هایلایت‌ها و ته‌رنگ پس‌زمینه.",
      },
      {
        key: "theme.secondary",
        label: "رنگ ثانویه",
        type: "color",
        default: "#0F73E6",
        help: "رنگ کنش‌ها: دکمه‌ی پرداخت، لینک‌ها، عنوان بنرها و حلقه‌ی فوکوس.",
      },
    ],
  },
  {
    key: "contact",
    label: "ارتباط با ما",
    description: "اطلاعاتی که در فوتر فروشگاه نمایش داده می‌شود.",
    fields: [
      {
        key: "contact.phone",
        label: "شماره تماس اصلی",
        type: "phone",
        default: "09330581953",
      },
      {
        key: "contact.phone2",
        label: "شماره تماس دوم",
        type: "phone",
        default: "",
        help: "خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "contact.email",
        label: "ایمیل",
        type: "email",
        default: "",
        help: "خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "contact.address",
        label: "آدرس",
        type: "textarea",
        default: "",
        help: "خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "contact.workingHours",
        label: "ساعات پاسخگویی",
        type: "text",
        default: "",
        placeholder: "شنبه تا پنجشنبه، ۹ تا ۱۸",
      },
      {
        key: "contact.instagram",
        label: "اینستاگرام",
        type: "url",
        default: "https://instagram.com/",
      },
      {
        key: "contact.telegram",
        label: "تلگرام",
        type: "url",
        default: "https://t.me/",
      },
      {
        key: "contact.whatsapp",
        label: "واتس‌اپ",
        type: "url",
        default: "",
        help: "خالی بگذارید تا آیکون واتس‌اپ نمایش داده نشود.",
      },
    ],
  },
  {
    key: "home",
    label: "صفحه اصلی",
    description: "عنوان بخش‌های صفحه‌ی نخست فروشگاه.",
    fields: [
      {
        key: "home.heading",
        label: "عنوان اصلی صفحه (H1)",
        type: "text",
        default: "پت شاپ آنلاین پت میل — خرید غذا و لوازم سگ و گربه",
        help: "برای موتورهای جستجو و صفحه‌خوان‌هاست و روی صفحه دیده نمی‌شود.",
      },
      {
        key: "home.categoriesTitle",
        label: "عنوان بخش دسته‌بندی‌ها",
        type: "text",
        default: "دسته‌بندی‌ها",
      },
      {
        key: "home.offersTitle",
        label: "عنوان بخش پیشنهادها",
        type: "text",
        default: "پیشنهادات ویژه",
      },
      {
        key: "home.productsTitle",
        label: "عنوان بخش محصولات",
        type: "text",
        default: "محصولات ویژه",
      },
      {
        key: "home.blogsTitle",
        label: "عنوان بخش مقالات",
        type: "text",
        default: "آخرین مقالات",
      },
      {
        key: "home.viewAllLabel",
        label: "متن لینک «مشاهده همه»",
        type: "text",
        default: "مشاهده همه",
      },
    ],
  },
  {
    key: "cart",
    label: "سبد خرید",
    fields: [
      {
        key: "cart.title",
        label: "عنوان صفحه",
        type: "text",
        default: "سبد خرید",
      },
      {
        key: "cart.emptyTitle",
        label: "عنوان سبد خالی",
        type: "text",
        default: "سبد خرید شما خالی است",
      },
      {
        key: "cart.emptyDescription",
        label: "توضیح سبد خالی",
        type: "textarea",
        default: "به نظر می‌رسد هنوز چیزی به سبد خرید اضافه نکرده‌اید.",
      },
      {
        key: "cart.emptyCtaLabel",
        label: "متن دکمه‌ی سبد خالی",
        type: "text",
        default: "شروع خرید",
      },
      {
        key: "cart.checkoutLabel",
        label: "متن دکمه‌ی تسویه‌حساب",
        type: "text",
        default: "ادامه‌ی فرآیند خرید",
      },
    ],
  },
  {
    key: "wishlist",
    label: "علاقه‌مندی‌ها",
    fields: [
      {
        key: "wishlist.title",
        label: "عنوان صفحه",
        type: "text",
        default: "علاقه‌مندی‌ها",
      },
      {
        key: "wishlist.emptyTitle",
        label: "عنوان لیست خالی",
        type: "text",
        default: "لیست علاقه‌مندی‌ها خالی است",
      },
      {
        key: "wishlist.emptyDescription",
        label: "توضیح لیست خالی",
        type: "textarea",
        default:
          "محصولاتی که دوست داری را اینجا ذخیره کن تا بعداً راحت پیدایشان کنی.",
      },
      {
        key: "wishlist.emptyCtaLabel",
        label: "متن دکمه‌ی لیست خالی",
        type: "text",
        default: "دیدن محصولات",
      },
      {
        key: "wishlist.detailsLabel",
        label: "متن دکمه‌ی جزئیات محصول",
        type: "text",
        default: "جزئیات محصول",
      },
    ],
  },
  {
    key: "orders",
    label: "سفارش‌ها",
    fields: [
      {
        key: "orders.title",
        label: "عنوان صفحه",
        type: "text",
        default: "سفارش‌های من",
      },
      {
        key: "orders.emptyTitle",
        label: "متن نبودِ سفارش",
        type: "text",
        default: "هنوز سفارشی ثبت نکرده‌اید",
      },
      {
        key: "orders.emptyCtaLabel",
        label: "متن دکمه‌ی نبودِ سفارش",
        type: "text",
        default: "شروع خرید",
      },
    ],
  },
  {
    key: "footer",
    label: "فوتر",
    fields: [
      {
        key: "footer.quickLinksTitle",
        label: "عنوان ستون دسترسی سریع",
        type: "text",
        default: "دسترسی سریع",
      },
      {
        key: "footer.contactTitle",
        label: "عنوان ستون ارتباط با ما",
        type: "text",
        default: "ارتباط با ما",
      },
      {
        key: "footer.categoriesTitle",
        label: "عنوان بخش دسته‌بندی محصولات",
        type: "text",
        default: "دسته‌بندی محصولات",
      },
      {
        key: "footer.quickLinks",
        label: "لینک‌های دسترسی سریع",
        type: "links",
        default: [
          { label: "خانه", href: "/" },
          { label: "دسته‌بندی‌ها", href: "/categories" },
          { label: "بلاگ", href: "/blogs" },
          { label: "پروفایل", href: "/profile" },
        ],
        help: "هر ردیف یک لینک ستون «دسترسی سریع» فوتر است. آدرس داخلی با / شروع می‌شود.",
      },
      {
        key: "footer.copyright",
        label: "متن کپی‌رایت",
        type: "text",
        default: "همه حقوق محفوظ است.",
        help: "سال و نام لاتین سایت به‌صورت خودکار پیش از این متن می‌آید.",
      },
    ],
  },
];

/** Every field, indexed by key — used to validate writes and build the defaults. */
export const SETTING_FIELDS: Map<string, SettingField> = new Map(
  SETTING_GROUPS.flatMap((group) => group.fields).map((field) => [
    field.key,
    field,
  ]),
);

/** The flat map of fallback values, used whenever a key has no override. */
export const DEFAULT_SETTINGS: Record<string, SettingValue> = Object.fromEntries(
  [...SETTING_FIELDS.values()].map((field) => [field.key, field.default]),
);
