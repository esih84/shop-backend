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
  | "links"
  | "list"
  | "select";

/** One choice of a `select` field: `value` is what gets stored, `label` what the panel shows. */
export interface SettingOption {
  value: string;
  label: string;
}

/** One row of a `links` field — a label and where it points. */
export interface SettingLink {
  label: string;
  href: string;
}

/** One row of a `list` field: its item fields' values, keyed by item field key. */
export type SettingListItem = Record<string, string>;

export type SettingValue =
  | string
  | number
  | boolean
  | SettingLink[]
  | SettingListItem[];

/** Input types a `list` row can hold. */
export type SettingItemType =
  | "text"
  | "textarea"
  | "phone"
  | "url"
  | "image"
  | "icon";

/** One column of a `list` field's rows. */
export interface SettingItemField {
  key: string;
  label: string;
  type: SettingItemType;
  /** A row missing a required value is dropped on save instead of rendered half-empty. */
  required?: boolean;
  placeholder?: string;
}

export interface SettingField {
  key: string;
  label: string;
  type: SettingType;
  default: SettingValue;
  /** Explanation shown under the field in the panel. */
  help?: string;
  placeholder?: string;
  /**
   * Sub-heading the panel draws above this field when it differs from the previous
   * field's, so a long group (the about page) reads as sections instead of one wall.
   */
  section?: string;
  /** `list` only: the columns every row has. */
  itemFields?: SettingItemField[];
  /** `list` only: what one row is called, for the "add" button ("افزودن شماره"). */
  itemLabel?: string;
  /** `select` only: the allowed values; anything else is rejected on save. */
  options?: SettingOption[];
}

/**
 * The icons an admin can pick for a list row (menu items, about-page values, phone
 * numbers). Keys are stored as-is; the storefront and the panel each map them to a
 * lucide icon in one file (`shop_front/shared/lib/setting-icons.ts`,
 * `pet-food-shop-dashboard/features/settings/setting-icons.ts`) — keep all three in step.
 */
export const SETTING_ICONS: { value: string; label: string }[] = [
  { value: "home", label: "خانه" },
  { value: "grid", label: "دسته‌بندی" },
  { value: "percent", label: "تخفیف" },
  { value: "newspaper", label: "مقاله" },
  { value: "heart", label: "قلب" },
  { value: "info", label: "اطلاعات" },
  { value: "phone", label: "تلفن" },
  { value: "headset", label: "پشتیبانی" },
  { value: "message", label: "پیام" },
  { value: "send", label: "تلگرام" },
  { value: "instagram", label: "اینستاگرام" },
  { value: "mail", label: "ایمیل" },
  { value: "map-pin", label: "مکان" },
  { value: "store", label: "فروشگاه" },
  { value: "shopping-bag", label: "خرید" },
  { value: "package", label: "بسته" },
  { value: "truck", label: "ارسال" },
  { value: "shield-check", label: "اصالت" },
  { value: "award", label: "کیفیت" },
  { value: "sparkles", label: "ویژه" },
  { value: "gift", label: "هدیه" },
  { value: "leaf", label: "طبیعی" },
  { value: "paw", label: "پنجه" },
  { value: "bone", label: "استخوان" },
  { value: "cat", label: "گربه" },
  { value: "dog", label: "سگ" },
  { value: "stethoscope", label: "سلامت" },
  { value: "clock", label: "زمان" },
  { value: "users", label: "مشتریان" },
  { value: "star", label: "ستاره" },
  { value: "smile", label: "رضایت" },
  { value: "user", label: "کاربر" },
];

/**
 * The menu/link target that opens the contact bottom sheet instead of navigating.
 * Works in any link the storefront renders, including footer quick links.
 */
export const CONTACT_SHEET_HREF = "#contact";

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
        label: "رنگ مکمل (زرد برند)",
        type: "color",
        default: "#F8BE12",
        help: "برچسب تخفیف، تب و چیپ فعال، شماره‌ی مراحل پرداخت، عدد سبد، دکمه‌های فرعی و ته‌رنگ پس‌زمینه. با رنگ دکمه‌های اصلی یکی نباشد.",
      },
      {
        key: "theme.secondary",
        label: "رنگ دکمه‌های اصلی (آبی برند)",
        type: "color",
        default: "#0F73E6",
        help: "اقدام اصلی هر صفحه: افزودن به سبد، ادامه‌ی خرید و پرداخت؛ همچنین قیمت‌ها، لینک‌ها، عنوان بنرها و حلقه‌ی فوکوس.",
      },
    ],
  },
  {
    key: "contact",
    label: "ارتباط با ما",
    description:
      "منبع واحد اطلاعات تماس: باتم‌شیت «تماس با ما»، فوتر، منوی کناری و صفحه‌ی درباره ما همه از همین‌جا می‌خوانند.",
    fields: [
      {
        key: "contact.sheetTitle",
        label: "عنوان باتم‌شیت تماس",
        type: "text",
        default: "تماس با ما",
      },
      {
        key: "contact.phones",
        label: "شماره‌های تماس",
        type: "list",
        itemLabel: "شماره",
        itemFields: [
          { key: "label", label: "عنوان", type: "text", placeholder: "پشتیبانی و ثبت سفارش" },
          { key: "number", label: "شماره", type: "phone", required: true, placeholder: "09151234567" },
          { key: "icon", label: "آیکون", type: "icon" },
        ],
        default: [{ label: "پشتیبانی", number: "09330581953", icon: "headset" }],
        help: "اولین شماره در کارت پشتیبانی منوی کناری و اطلاعات ساختاریافته‌ی گوگل هم استفاده می‌شود.",
      },
      {
        key: "contact.addresses",
        label: "آدرس‌ها",
        type: "list",
        itemLabel: "آدرس",
        itemFields: [
          { key: "title", label: "عنوان", type: "text", placeholder: "فروشگاه مرکزی" },
          { key: "tag", label: "برچسب", type: "text", placeholder: "حضوری" },
          { key: "address", label: "آدرس", type: "textarea", required: true },
          { key: "hours", label: "ساعت کاری", type: "text", placeholder: "۱۰ تا ۲۲" },
        ],
        default: [],
        help: "هر تعداد آدرس که بخواهید؛ خالی بگذارید تا بخش آدرس نمایش داده نشود.",
      },
      {
        key: "contact.email",
        label: "ایمیل",
        type: "email",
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
    key: "menu",
    label: "منوی کناری",
    description:
      "منوی همبرگری بالای صفحه که از کنار باز می‌شود. ترتیب ردیف‌ها همان ترتیب نمایش است.",
    fields: [
      {
        key: "menu.enabled",
        label: "نمایش دکمه‌ی منو",
        type: "boolean",
        default: true,
        help: "خاموش باشد، دکمه‌ی همبرگری از هدر حذف می‌شود.",
      },
      {
        key: "menu.showAccount",
        label: "کارت ورود / حساب کاربری در بالای منو",
        type: "boolean",
        default: true,
      },
      {
        key: "menu.items",
        label: "لینک‌های اصلی",
        type: "list",
        itemLabel: "لینک",
        itemFields: [
          { key: "label", label: "عنوان", type: "text", required: true },
          { key: "href", label: "آدرس", type: "url", required: true, placeholder: "/categories" },
          { key: "icon", label: "آیکون", type: "icon" },
        ],
        default: [
          { label: "خانه", href: "/", icon: "home" },
          { label: "دسته‌بندی‌ها", href: "/categories", icon: "grid" },
          { label: "پیشنهادهای ویژه", href: "/offers", icon: "percent" },
          { label: "بلاگ", href: "/blogs", icon: "newspaper" },
          { label: "علاقه‌مندی‌ها", href: "/wishlist", icon: "heart" },
        ],
        help: `آدرس داخلی با / شروع می‌شود. آدرس ${CONTACT_SHEET_HREF} باتم‌شیت «تماس با ما» را باز می‌کند.`,
      },
      {
        key: "menu.secondaryItems",
        label: "لینک‌های پایین منو",
        type: "list",
        itemLabel: "لینک",
        itemFields: [
          { key: "label", label: "عنوان", type: "text", required: true },
          { key: "href", label: "آدرس", type: "url", required: true, placeholder: "/about" },
          { key: "icon", label: "آیکون", type: "icon" },
        ],
        default: [
          { label: "درباره ما", href: "/about", icon: "info" },
          { label: "تماس با ما", href: CONTACT_SHEET_HREF, icon: "phone" },
        ],
        help: "زیر یک خط جداکننده نمایش داده می‌شوند.",
      },
      {
        key: "menu.showSupport",
        label: "کارت پشتیبانی در پایین منو",
        type: "boolean",
        default: true,
        help: "اولین شماره‌ی «ارتباط با ما» را با دکمه‌ی تماس نشان می‌دهد.",
      },
      {
        key: "menu.supportLabel",
        label: "عنوان کارت پشتیبانی",
        type: "text",
        default: "پشتیبانی",
      },
    ],
  },
  {
    key: "about",
    label: "درباره ما",
    description:
      "محتوای صفحه‌ی /about. هر بخش کلید روشن/خاموش خودش را دارد و بخشی که خالی بماند هم نمایش داده نمی‌شود.",
    fields: [
      {
        key: "about.enabled",
        label: "انتشار صفحه",
        type: "boolean",
        default: true,
        help: "خاموش باشد، صفحه ۴۰۴ می‌دهد و از نقشه‌ی سایت حذف می‌شود.",
        section: "کلی",
      },
      {
        key: "about.metaTitle",
        label: "عنوان صفحه (تب مرورگر و گوگل)",
        type: "text",
        default: "درباره ما",
      },
      {
        key: "about.metaDescription",
        label: "توضیح متا",
        type: "textarea",
        default:
          "آشنایی با پت میل؛ فروشگاه آنلاین غذا و لوازم سگ و گربه، و چیزهایی که برایمان مهم است.",
      },
      {
        key: "about.heroEyebrow",
        label: "برچسب بالای عنوان",
        type: "text",
        default: "داستان پت میل",
        section: "بخش اول (بالای صفحه)",
      },
      {
        key: "about.heroTitle",
        label: "عنوان اصلی",
        type: "text",
        default: "برای دوست‌های پشمالو،",
      },
      {
        key: "about.heroHighlight",
        label: "ادامه‌ی عنوان (رنگی)",
        type: "text",
        default: "با دلی بزرگ",
        help: "در خط بعد و با رنگ برند نمایش داده می‌شود؛ خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "about.heroText",
        label: "متن معرفی",
        type: "textarea",
        default:
          "پت میل از یک دغدغه‌ی ساده شروع شد: خرید غذا و لوازم سگ و گربه باید مطمئن، سریع و بی‌دردسر باشد.",
      },
      {
        key: "about.heroImage",
        label: "تصویر اصلی",
        type: "image",
        default: "",
        help: "خالی بگذارید تا یک تصویر جایگزین با رنگ برند نمایش داده شود.",
      },
      {
        key: "about.heroBadge",
        label: "نشان روی تصویر",
        type: "text",
        default: "",
        placeholder: "از سال ۱۴۰۲",
        help: "خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "about.heroCtaLabel",
        label: "متن دکمه‌ی اصلی",
        type: "text",
        default: "مشاهده محصولات",
      },
      {
        key: "about.heroCtaHref",
        label: "لینک دکمه‌ی اصلی",
        type: "url",
        default: "/products",
      },
      {
        key: "about.heroContactLabel",
        label: "متن دکمه‌ی تماس",
        type: "text",
        default: "تماس با ما",
        help: "باتم‌شیت «تماس با ما» را باز می‌کند؛ خالی بگذارید تا دکمه نمایش داده نشود.",
      },
      {
        key: "about.statsEnabled",
        label: "نمایش بخش آمار",
        type: "boolean",
        default: true,
        section: "آمار",
      },
      {
        key: "about.stats",
        label: "آمار",
        type: "list",
        itemLabel: "آمار",
        itemFields: [
          { key: "value", label: "عدد", type: "text", required: true, placeholder: "+۳۰۰۰" },
          { key: "label", label: "توضیح", type: "text", required: true, placeholder: "مشتری راضی" },
        ],
        default: [],
      },
      {
        key: "about.storyEnabled",
        label: "نمایش بخش داستان",
        type: "boolean",
        default: true,
        section: "داستان ما",
      },
      {
        key: "about.storyTitle",
        label: "عنوان",
        type: "text",
        default: "داستان ما",
      },
      {
        key: "about.storyText",
        label: "متن",
        type: "textarea",
        default:
          "دوست پشمالوی خانه فقط به غذا نیاز ندارد؛ بازی، آرامش و رسیدگی هم بخشی از زندگی اوست. کسی هم که از او مراقبت می‌کند به اطلاعات روشن و انتخاب‌های مطمئن نیاز دارد.\n\nپت میل را ساختیم تا خرید غذا و لوازم سگ و گربه ساده‌تر شود: محصول اصل، قیمت روشن و کسی که پیش از خرید به سؤال‌هایتان جواب بدهد.",
        help: "برای پاراگراف جدید یک خط خالی بگذارید.",
      },
      {
        key: "about.storyQuote",
        label: "جمله‌ی برجسته",
        type: "text",
        default: "دوست‌های کوچک ما، سهم بزرگی از حال خوب خانه دارند.",
        help: "خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "about.valuesEnabled",
        label: "نمایش بخش ارزش‌ها",
        type: "boolean",
        default: true,
        section: "ارزش‌ها",
      },
      {
        key: "about.valuesTitle",
        label: "عنوان",
        type: "text",
        default: "چیزهایی که برایمان مهم‌اند",
      },
      {
        key: "about.values",
        label: "کارت‌ها",
        type: "list",
        itemLabel: "کارت",
        itemFields: [
          { key: "icon", label: "آیکون", type: "icon" },
          { key: "title", label: "عنوان", type: "text", required: true },
          { key: "text", label: "متن", type: "textarea" },
        ],
        default: [
          {
            icon: "shield-check",
            title: "فقط کالای اصل",
            text: "محصولات را از تأمین‌کننده‌های معتبر و با تاریخ انقضای مشخص تهیه می‌کنیم.",
          },
          {
            icon: "truck",
            title: "ارسال سریع",
            text: "سفارش‌ها را در کوتاه‌ترین زمان آماده و ارسال می‌کنیم.",
          },
          {
            icon: "heart",
            title: "همراهی و مشاوره",
            text: "پیش از خرید، درباره‌ی نیاز پتتان کنارتان هستیم.",
          },
        ],
      },
      {
        key: "about.galleryEnabled",
        label: "نمایش گالری",
        type: "boolean",
        default: true,
        section: "گالری",
      },
      {
        key: "about.galleryTitle",
        label: "عنوان",
        type: "text",
        default: "نمایی از فروشگاه",
      },
      {
        key: "about.gallery",
        label: "تصاویر",
        type: "list",
        itemLabel: "تصویر",
        itemFields: [
          { key: "image", label: "تصویر", type: "image", required: true },
          { key: "alt", label: "توضیح تصویر (برای گوگل)", type: "text" },
        ],
        default: [],
        help: "تصویر اول بزرگ‌تر نمایش داده می‌شود.",
      },
      {
        key: "about.ctaEnabled",
        label: "نمایش بنر پایین صفحه",
        type: "boolean",
        default: true,
        section: "بنر پایین صفحه",
      },
      {
        key: "about.ctaTitle",
        label: "عنوان",
        type: "text",
        default: "سؤالی دارید؟",
      },
      {
        key: "about.ctaText",
        label: "متن",
        type: "textarea",
        default: "برای انتخاب غذای مناسب یا پیگیری سفارش، با ما در تماس باشید.",
      },
      {
        key: "about.ctaContactLabel",
        label: "متن دکمه‌ی تماس",
        type: "text",
        default: "تماس با ما",
        help: "خالی بگذارید تا دکمه نمایش داده نشود.",
      },
      {
        key: "about.ctaShopLabel",
        label: "متن دکمه‌ی دوم",
        type: "text",
        default: "مشاهده فروشگاه",
        help: "خالی بگذارید تا دکمه نمایش داده نشود.",
      },
      {
        key: "about.ctaShopHref",
        label: "لینک دکمه‌ی دوم",
        type: "url",
        default: "/products",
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
        key: "home.offersEyebrow",
        label: "متن کوچک بالای عنوان پیشنهادها",
        type: "text",
        default: "تخفیف‌های فعال",
        help: "خط کوتاهی که بالای عنوان بخش پیشنهادها دیده می‌شود. خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "home.productsTitle",
        label: "عنوان بخش محصولات",
        type: "text",
        default: "محصولات ویژه",
      },
      {
        key: "home.productsEyebrow",
        label: "متن کوچک بالای عنوان محصولات",
        type: "text",
        default: "ویترین محصولات",
        help: "خط کوتاهی که بالای عنوان بخش محصولات دیده می‌شود. خالی بگذارید تا نمایش داده نشود.",
      },
      {
        key: "home.productsText",
        label: "یک خط زیر عنوان محصولات",
        type: "text",
        default: "از نیاز شروع کن؛ با اطلاعات انتخاب کن.",
        help: "در طرح جسیما زیر عنوان ویترین محصولات می‌آید. خالی = نمایش داده نمی‌شود.",
      },
      {
        key: "home.blogsTitle",
        label: "عنوان بخش مقالات",
        type: "text",
        default: "آخرین مقالات",
      },
      {
        key: "home.blogsEyebrow",
        label: "متن کوچک بالای عنوان مقالات",
        type: "text",
        default: "مجله",
        help: "خالی = نمایش داده نمی‌شود.",
      },
      {
        key: "home.makersShow",
        label: "نمایش بخش «برندها» در صفحه‌ی اصلی",
        type: "boolean",
        default: true,
        help: "ردیف برندها با عنوان و توضیح (طرح جسیما).",
      },
      {
        key: "home.makersEyebrow",
        label: "متن کوچک بالای بخش برندها",
        type: "text",
        default: "برندها",
      },
      {
        key: "home.makersTitle",
        label: "عنوان بخش برندها",
        type: "text",
        default: "تولیدکننده را هم بشناس.",
      },
      {
        key: "home.makersText",
        label: "توضیح بخش برندها",
        type: "text",
        default: "از کنار هر محصول، به محصولات همان برند برس.",
      },
      {
        key: "home.kindnessShow",
        label: "نمایش بخش «داستان مهربانی» در صفحه‌ی اصلی",
        type: "boolean",
        default: true,
        help: "کادر رنگی با یک داستان کوتاه و لینک (طرح جسیما).",
      },
      {
        key: "home.kindnessTone",
        label: "رنگ زمینه‌ی داستان مهربانی",
        type: "select",
        default: "olive",
        options: [
          { value: "olive", label: "زیتونی" },
          { value: "sage", label: "مریمی" },
          { value: "sand", label: "کرم" },
          { value: "clay", label: "سفالی" },
          { value: "stone", label: "سنگی" },
        ],
        help: "از رنگ‌های طرح جسیما؛ رنگ آیکون هم با آن هماهنگ می‌شود.",
      },
      {
        key: "home.kindnessIcon",
        label: "آیکون داستان مهربانی",
        type: "select",
        default: "heart",
        options: [
          { value: "heart", label: "قلب" },
          { value: "paw", label: "پنجه" },
          { value: "cat", label: "گربه" },
          { value: "dog", label: "سگ" },
          { value: "box", label: "جعبه" },
          { value: "bag", label: "کیسه‌ی خرید" },
        ],
      },
      {
        key: "home.kindnessEyebrow",
        label: "متن کوچک بالای داستان مهربانی",
        type: "text",
        default: "بسته‌های مهربانی",
      },
      {
        key: "home.kindnessTitle",
        label: "عنوان داستان مهربانی",
        type: "text",
        default: "محبت، از خانه‌ی ما فراتر می‌رود.",
      },
      {
        key: "home.kindnessText",
        label: "متن داستان مهربانی",
        type: "textarea",
        default: "داستان همکاری ما با حامیان و غذارسان‌های حیوانات را بخوان.",
      },
      {
        key: "home.kindnessLinkLabel",
        label: "متن لینک داستان مهربانی",
        type: "text",
        default: "داستان بسته‌های مهربانی",
        help: "خالی = بدون لینک.",
      },
      {
        key: "home.kindnessLink",
        label: "آدرس لینک داستان مهربانی",
        type: "url",
        default: "/about",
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
      {
        key: "cart.addedTitle",
        label: "تیتر پنجره‌ی افزودن به سبد",
        type: "text",
        default: "کالا اضافه شد!",
        section: "پنجره‌ی «افزودن به سبد»",
        help: "بعد از افزودن موفق یک کالا به سبد، بالای پنجره‌ی تأیید نمایش داده می‌شود.",
      },
      {
        key: "cart.addedCtaLabel",
        label: "متن دکمه‌ی رفتن به سبد",
        type: "text",
        default: "برو به سبد خرید",
      },
      {
        key: "cart.showCampaignProgress",
        label: "نمایش خط پیشرفت کمپین جسیما",
        type: "boolean",
        default: false,
      },
      {
        key: "cart.addedSuggestTitle",
        label: "عنوان فهرست پیشنهادها",
        type: "text",
        default: "خرید رو کامل‌تر کن",
        help: "فقط وقتی پیشنهادی برای نمایش وجود دارد دیده می‌شود.",
      },
      {
        key: "cart.addedDescription",
        label: "توضیح برای صفحه‌خوان",
        type: "text",
        default: "کالا به سبد خرید اضافه شد",
        help: "روی صفحه دیده نمی‌شود؛ فقط صفحه‌خوان‌ها آن را می‌خوانند.",
      },
      {
        key: "cart.addedCloseLabel",
        label: "متن دکمه‌ی بستن",
        type: "text",
        default: "بستن",
        help: "روی صفحه دیده نمی‌شود؛ صفحه‌خوان‌ها آن را می‌خوانند.",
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
      {
        key: "orders.requireLogin",
        label: "ثبت سفارش فقط با ورود به حساب",
        type: "boolean",
        default: true,
        help: "اگر خاموش باشد، مشتری می‌تواند بدون کد تأیید و فقط با وارد کردن شماره موبایل سفارش ثبت و پرداخت کند. سفارش به حساب همان شماره اضافه می‌شود و لینک پیگیری با پیامک برایش فرستاده می‌شود.",
      },
      {
        key: "orders.pendingNoticeEnabled",
        label: "نمایش یادآوری سفارش پرداخت‌نشده",
        type: "boolean",
        default: true,
        help: "به کاربری که سفارش در انتظار پرداخت دارد، در گوشه‌ی صفحه یادآوری نشان داده می‌شود.",
      },
      {
        key: "orders.pendingNoticeTitle",
        label: "عنوان یادآوری پرداخت",
        type: "text",
        default: "یک سفارش پرداخت‌نشده دارید",
      },
      {
        key: "orders.pendingNoticeDescription",
        label: "متن یادآوری پرداخت",
        type: "textarea",
        default:
          "سفارش {orderNumber} به مبلغ {amount} هنوز پرداخت نشده است. تا {deadline} فرصت پرداخت دارید؛ پس از آن سفارش لغو می‌شود.",
        help: "{orderNumber} شماره‌ی سفارش، {amount} مبلغ قابل پرداخت و {deadline} مهلت پرداخت را نشان می‌دهد.",
      },
      {
        key: "orders.pendingNoticeCtaLabel",
        label: "متن دکمه‌ی یادآوری پرداخت",
        type: "text",
        default: "مشاهده سفارش",
      },
    ],
  },
  {
    key: "club",
    label: "باشگاه مشتریان",
    description:
      "تا وقتی باشگاه خاموش است، در سایت دیده نمی‌شود و امتیازی جمع نمی‌شود. تغییر عددها فقط روی امتیازهای بعدی اثر دارد؛ امتیازی که قبلاً داده شده عوض نمی‌شود.",
    fields: [
      {
        key: "club.enabled",
        label: "باشگاه مشتریان فعال باشد",
        type: "boolean",
        default: false,
        help: "با روشن کردن، امتیاز از همان لحظه برای خریدهای پرداخت‌شده جمع می‌شود؛ خریدهای قبل از آن امتیاز نمی‌گیرند. با خاموش کردن، امتیاز مشتری‌ها پاک نمی‌شود و کدهای گرفته‌شده تا تاریخ انقضا معتبر می‌مانند.",
      },
      {
        key: "club.purchaseTomanPerPoint",
        label: "هر چند تومان خرید = ۱ امتیاز",
        type: "number",
        default: 10000,
        section: "امتیاز خرید",
        help: "روی مبلغ پرداخت‌شده‌ی سفارش (بعد از تخفیف‌ها) حساب می‌شود و همان لحظه‌ی پرداخت واریز می‌شود. با لغو یا مرجوعی سفارش پس گرفته می‌شود. صفر یعنی خرید امتیاز ندارد.",
      },
      {
        key: "club.welcomeEnabled",
        label: "هدیه‌ی خوش‌آمد",
        type: "boolean",
        default: true,
        section: "امتیازهای هدیه",
      },
      {
        key: "club.welcomePoints",
        label: "امتیاز خوش‌آمد",
        type: "number",
        default: 50,
      },
      {
        key: "club.profileEnabled",
        label: "امتیاز تکمیل مشخصات",
        type: "boolean",
        default: true,
        help: "وقتی نام، نام خانوادگی و تاریخ تولد پر شده باشد، یک بار داده می‌شود.",
      },
      {
        key: "club.profilePoints",
        label: "امتیاز تکمیل مشخصات",
        type: "number",
        default: 30,
      },
      {
        key: "club.petEnabled",
        label: "امتیاز معرفی پت",
        type: "boolean",
        default: true,
        help: "با ثبت اولین پت یک بار داده می‌شود؛ ثبت پت دوباره یا تغییر نامش امتیاز تازه نمی‌دهد. همین امتیاز در مسیر همراهی هم نشان داده می‌شود.",
      },
      {
        key: "club.petPoints",
        label: "امتیاز معرفی پت",
        type: "number",
        default: 30,
      },
      {
        key: "club.giftsLockedUntilFirstOrder",
        label: "قفل امتیازهای هدیه تا اولین خرید",
        type: "boolean",
        default: true,
        help: "امتیاز خوش‌آمد، مشخصات و پت ثبت می‌شود ولی تا اولین سفارش پرداخت‌شده قابل خرج نیست. جلوی ساختن حساب الکی برای جمع کردن امتیاز را می‌گیرد.",
      },
      {
        key: "club.journeyFirstOrderPoints",
        label: "امتیاز اولین خرید",
        type: "number",
        default: 50,
        section: "مسیر همراهی",
        help: "امتیاز هر مرحله یک بار داده می‌شود و اگر سفارشِ آن مرحله لغو شود پس گرفته می‌شود. صفر یعنی مرحله فقط به‌عنوان پیشرفت نشان داده شود.",
      },
      {
        key: "club.journeyMidOrders",
        label: "مرحله‌ی چهارم: تعداد سفارش",
        type: "number",
        default: 3,
      },
      {
        key: "club.journeyMidPoints",
        label: "مرحله‌ی چهارم: امتیاز",
        type: "number",
        default: 100,
      },
      {
        key: "club.journeyTopOrders",
        label: "مرحله‌ی پنجم: تعداد سفارش",
        type: "number",
        default: 5,
      },
      {
        key: "club.journeyTopPoints",
        label: "مرحله‌ی پنجم: امتیاز",
        type: "number",
        default: 200,
      },
      {
        key: "club.ruleVersion",
        label: "نسخه‌ی قانون مسیر همراهی",
        type: "number",
        default: 1,
        help: "با بالا بردن این عدد، پاداش مرحله‌های خرید برای همه از نو قابل دریافت می‌شود (کسی که قبلاً گرفته، دوباره هم می‌گیرد). فقط وقتی عوضش کنید که واقعاً چنین چیزی می‌خواهید.",
      },
      {
        key: "club.expiryMonths",
        label: "انقضای امتیاز (ماه)",
        type: "number",
        default: 12,
        section: "انقضا",
        help: "هر امتیاز این تعداد ماه بعد از واریز منقضی می‌شود؛ امتیازهای قدیمی‌تر زودتر خرج می‌شوند. صفر یعنی بدون انقضا.",
      },
      {
        key: "club.checkoutRedeemEnabled",
        label: "کسر مستقیم امتیاز در صفحه‌ی پرداخت",
        type: "boolean",
        default: false,
        section: "کسر امتیاز در پرداخت",
        help: "اگر روشن باشد، مشتری می‌تواند بدون گرفتن پاداش، امتیازش را مستقیم از مبلغ سفارش کم کند.",
      },
      {
        key: "club.checkoutPointValue",
        label: "ارزش هر امتیاز در پرداخت (تومان)",
        type: "number",
        default: 100,
      },
      {
        key: "club.homeInviteTitle",
        label: "عنوان دعوت صفحه‌ی اصلی",
        type: "text",
        default: "به باشگاه همراهان بپیوند",
        section: "متن‌ها",
      },
      {
        key: "club.homeInviteText",
        label: "متن دعوت صفحه‌ی اصلی",
        type: "textarea",
        default:
          "با هر خرید امتیاز بگیر و آن را به کد تخفیف، تخفیف ارسال یا هدیه به بسته‌های مهربانی تبدیل کن.",
        help: "فقط به مهمان‌ها نشان داده می‌شود.",
      },
      {
        key: "club.kindnessTitle",
        label: "عنوان بسته‌های مهربانی",
        type: "text",
        default: "بسته‌های مهربانی",
      },
      {
        key: "club.kindnessText",
        label: "متن بسته‌های مهربانی",
        type: "textarea",
        default:
          "امتیازت را هدیه کن تا با هم برای پناهگاه‌های حیوانات غذا بفرستیم.",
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
        key: "footer.addressTitle",
        label: "عنوان بخش آدرس",
        type: "text",
        default: "آدرس فروشگاه",
        help: "برای آدرس‌هایی که در «ارتباط با ما» عنوان ندارند استفاده می‌شود. بخش آدرس فقط وقتی نمایش داده می‌شود که دست‌کم یک آدرس وارد شده باشد.",
      },
      {
        key: "footer.categoriesTitle",
        label: "عنوان بخش دسته‌بندی محصولات",
        type: "text",
        default: "دسته‌بندی محصولات",
      },
      {
        key: "footer.socialEyebrow",
        label: "متن کوچک بالای بخش شبکه‌های اجتماعی",
        type: "text",
        default: "بیرون از سایت هم کنار همیم",
        help: "خالی بگذارید تا نمایش داده نشود. بخش شبکه‌های اجتماعی فقط وقتی دیده می‌شود که دست‌کم یک لینک در «ارتباط با ما» وارد شده باشد.",
      },
      {
        key: "footer.socialTitle",
        label: "عنوان بخش شبکه‌های اجتماعی",
        type: "text",
        default: "ما را دنبال کنید.",
      },
      {
        key: "footer.socialText",
        label: "توضیح بخش شبکه‌های اجتماعی",
        type: "text",
        default: "تخفیف‌ها، محصولات تازه و نکته‌های نگهداری در شبکه‌های اجتماعی.",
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
  {
    key: "wallet",
    label: "کیف پول",
    description:
      "اعتبار مشتری از برگشت وجه سفارش‌ها و افزایش دستی فروشگاه؛ در خرید بعدی خرج می‌شود و منقضی نمی‌شود. موجودی‌ها و افزایش/کسر دستی در صفحه‌ی «کیف پول‌ها»ی پنل است.",
    fields: [
      {
        key: "wallet.enabled",
        label: "فعال بودن کیف پول",
        type: "boolean",
        default: false,
        help: "خاموش باشد، کیف پول در سایت نمایش داده نمی‌شود و در خرید خرج نمی‌شود. موجودی‌ها حفظ می‌شوند و از پنل قابل ویرایش‌اند.",
      },
      {
        key: "wallet.title",
        label: "عنوان کیف پول",
        type: "text",
        default: "کیف پول",
      },
      {
        key: "wallet.checkoutLabel",
        label: "متن گزینه‌ی کیف پول در صفحه‌ی پرداخت",
        type: "text",
        default: "پرداخت از کیف پول",
      },
      {
        key: "wallet.checkoutHint",
        label: "توضیح زیر گزینه‌ی کیف پول",
        type: "text",
        default: "موجودی کیف پول از مبلغ سفارش کم می‌شود و باقی آن با درگاه پرداخت می‌شود.",
      },
      {
        key: "wallet.emptyText",
        label: "متن تاریخچه‌ی خالی",
        type: "text",
        default: "هنوز تراکنشی در کیف پول شما ثبت نشده است.",
      },
      {
        key: "wallet.refundToWalletDefault",
        label: "برگشت وجه به کیف پول، پیش‌فرض لغو سفارش",
        type: "boolean",
        default: true,
        help: "در پنجره‌ی لغو یا مرجوعی سفارش پرداخت‌شده، گزینه‌ی «برگشت مبلغ به کیف پول» از پیش انتخاب شده باشد.",
      },
      {
        key: "wallet.withdrawEnabled",
        label: "برداشت به حساب بانکی",
        type: "boolean",
        default: false,
        section: "برداشت",
        help: "روشن باشد، مشتری می‌تواند با وارد کردن شبا درخواست برداشت بدهد. مبلغ تا واریز یا رد درخواست در کیف پول کنار گذاشته می‌شود.",
      },
      {
        key: "wallet.withdrawMin",
        label: "حداقل مبلغ برداشت (تومان)",
        type: "number",
        default: 50000,
      },
      {
        key: "wallet.withdrawNote",
        label: "توضیح فرم برداشت",
        type: "text",
        default: "درخواست‌ها حداکثر ظرف ۳ روز کاری بررسی و به حساب شما واریز می‌شوند.",
      },
      {
        key: "wallet.withdrawRejectReasons",
        label: "دلایل رد درخواست برداشت",
        type: "list",
        itemLabel: "دلیل",
        itemFields: [{ key: "label", label: "دلیل", type: "text", required: true }],
        default: [
          { label: "نام صاحب حساب با شماره‌ی شبا یکی نیست" },
          { label: "شماره‌ی شبا نامعتبر یا غیرفعال است" },
          { label: "حساب بانکی به نام خود شما نیست" },
          { label: "درخواست تکراری است" },
          { label: "برای بررسی بیشتر با پشتیبانی تماس بگیرید" },
        ],
        help: "در پنجره‌ی رد درخواست برداشت از این فهرست انتخاب می‌شود؛ دلیل به مشتری نمایش داده و پیامک می‌شود.",
      },
      {
        key: "wallet.withdrawSms",
        label: "پیامک واریز و رد برداشت",
        type: "boolean",
        default: false,
        help: "اول دو قالب wallet_withdrawal_paid و wallet_withdrawal_rejected را در پنل کاوه‌نگار بسازید و تأیید بگیرید، بعد روشن کنید.",
      },
    ],
  },
  {
    key: "legal",
    label: "قوانین و سیاست‌ها",
    description:
      "محتوای صفحه‌های /terms، /returns و /privacy. صفحه‌ای که هیچ بندی نداشته باشد ۴۰۴ می‌دهد و لینکش از فوتر و نقشه‌ی سایت حذف می‌شود.",
    fields: [
      ...legalPageFields("terms", "قوانین و مقررات", "/terms"),
      ...legalPageFields("returns", "شرایط مرجوعی و لغو سفارش", "/returns"),
      ...legalPageFields("privacy", "حریم خصوصی", "/privacy"),
    ],
  },
];

/** The three fields every legal page has: its title, its last-updated line and its clauses. */
function legalPageFields(page: string, title: string, path: string): SettingField[] {
  return [
    {
      key: `legal.${page}Title`,
      label: "عنوان صفحه",
      type: "text",
      default: title,
      section: `${title} (${path})`,
    },
    {
      key: `legal.${page}Updated`,
      label: "تاریخ آخرین به‌روزرسانی",
      type: "text",
      default: "",
      placeholder: "۲۰ آبان ۱۴۰۵",
      help: "زیر عنوان نمایش داده می‌شود؛ خالی بگذارید تا نمایش داده نشود.",
    },
    {
      key: `legal.${page}`,
      label: "بندها",
      type: "list",
      itemLabel: "بند",
      itemFields: [
        { key: "title", label: "عنوان بند", type: "text" },
        { key: "text", label: "متن", type: "textarea", required: true },
      ],
      default: [],
      help: "هر بند یک بخش صفحه است. در متن، هر خط یک پاراگراف یا مورد فهرست است.",
    },
  ];
}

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
