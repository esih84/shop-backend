/**
 * Name and slug normalisation rules for the product catalogue.
 *
 * The catalogue was bulk-imported from a spreadsheet and carries the spelling of whoever typed it:
 * missing ezafe ("غذا سگ" instead of "غذای سگ"), spelled-out numbers nobody searches for
 * ("وزن ده کیلوگرم"), glued words ("کنسروگربه", "حجم300") and one brand written two ways.
 * Slugs are worse — they are `{brand}-{counter}` and carry no keyword at all.
 *
 * Shared by preview.mjs (writes nothing) and apply.mjs so both produce identical output.
 */

const PERSIAN_DIGITS = ["۰", "۱", "۲", "۳", "۴", "۵", "۶", "۷", "۸", "۹"];

/** Latin/Arabic-Indic digits → Persian digits, so one style is used throughout. */
export function toPersianDigits(text) {
  return text.replace(/[0-9٠-٩]/g, (d) => {
    const value = d.charCodeAt(0) >= 0x0660 ? d.charCodeAt(0) - 0x0660 : Number(d);
    return PERSIAN_DIGITS[value];
  });
}

/** Persian/Arabic digits → Latin, for parsing numbers back out of a name. */
export function toLatinDigits(text) {
  return text
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660));
}

/** Spelled-out Persian numbers used in the catalogue. */
const NUMBER_WORDS = {
  "نیم": "0.5",
  "یک": "1",
  "دو": "2",
  "سه": "3",
  "چهار": "4",
  "پنج": "5",
  "شش": "6",
  "هفت": "7",
  "هشت": "8",
  "نه": "9",
  "ده": "10",
  "دوازده": "12",
  "پانزده": "15",
  "شانزده": "16",
  "هفده": "17",
  "هجده": "18",
  "بیست": "20",
  "بیست و پنج": "25",
  "پنجاه": "50",
  "صد": "100",
  "صدعددی": "100 عددی",
  "دویست": "200",
  "سیصد": "300",
  "چهارصد": "400",
  "پانصد": "500",
  "هشتصد": "800",
};

/** Units, normalised to one spelling each. */
const UNIT_ALIASES = [
  [/کیلو\s*گرم/g, "کیلوگرم"],
  [/کیلویی/g, "کیلوگرم"],
  [/میلی\s*لیتر/g, "میلی‌لیتر"],
  [/میلی\s*گرم/g, "میلی‌گرم"],
  [/(^|\s)سی\s*سی(?=\s|$)/g, "$1میلی‌لیتر"],
  // "۳۰۰ میل" is the shorthand for millilitres; `\b` cannot express this boundary for Persian.
  [/(\d)\s*میل(?=\s|$)/g, "$1 میلی‌لیتر"],
  [/لیتری/g, "لیتر"],
];

/**
 * Words that were typed without the separating space. Ordered longest-first so a longer
 * replacement is not broken up by a shorter one.
 */
const GLUED_WORDS = [
  [/کنسروپرمیوم/g, "کنسرو پرمیوم"],
  [/کنسروسگ/g, "کنسرو سگ"],
  [/کنسروگربه/g, "کنسرو گربه"],
  [/کنسروپته/g, "کنسرو پته"],
  [/پابلووزن/g, "پابلو وزن"],
  [/نیلزرایحه/g, "نیلز رایحه"],
  [/باروغن/g, "با روغن"],
  [/ضدحساسیت/g, "ضد حساسیت"],
  [/ضدانگل/g, "ضد انگل"],
  [/ضدشوره/g, "ضد شوره"],
  [/وآنتی/g, "و آنتی"],
  [/کدوتنبل/g, "کدو تنبل"],
  [/وگربه/g, "و گربه"],
  [/وسگ/g, "و سگ"],
  [/ومرغ/g, "و مرغ"],
  [/وماهی/g, "و ماهی"],
  [/فیدارپاتیرا/g, "فیدار پاتیرا"],
  [/کوکوپت/g, "کوکو پت"],
  [/ویتاپت/g, "ویتا پت"],
];

/** Plain misspellings and inconsistent brand/word spellings. */
const SPELLING_FIXES = [
  [/خشگ/g, "خشک"],
  [/سوپرپریمویم/g, "سوپر پرمیوم"],
  [/سوپرپرمیوم/g, "سوپر پرمیوم"],
  [/سوپر‌*\s*پرمیوم/g, "سوپر پرمیوم"],
  [/التراپرمیوم/g, "اولترا پرمیوم"],
  [/الترا\s*پرمیوم/g, "اولترا پرمیوم"],
  [/اولتراپرمیوم/g, "اولترا پرمیوم"],
  // The brand is written both "سلین" and "سلبن"; its own slug is `celebone`, so "سلبن" wins.
  [/سلین/g, "سلبن"],
];

/**
 * Ezafe that the importer dropped: "غذا سگ" is not a phrase anyone searches for.
 *
 * `\b` is useless here — JavaScript defines it in terms of ASCII word characters, so `\bغذا`
 * never matches. Every boundary in this file uses `(^|\s)` instead.
 */
const EZAFE_FIXES = [
  [/(^|\s)غذا(?=\s+(سگ|گربه|بچه|توله|خشک|تر))/g, "$1غذای"],
];

/**
 * Normalises a product name.
 * Every rule here is a spelling/formatting fix — none of them change what the product is.
 */
export function normalizeName(rawName) {
  let name = String(rawName ?? "").trim();

  // Arabic letters that sneak in from copy-paste
  name = name.replace(/ي/g, "ی").replace(/ك/g, "ک");
  name = name.replace(/‌+/g, "‌");

  for (const [pattern, replacement] of GLUED_WORDS) name = name.replace(pattern, replacement);
  for (const [pattern, replacement] of SPELLING_FIXES) name = name.replace(pattern, replacement);

  // Separate a number stuck to the word before or after it ("حجم300", "وزن400گرم").
  name = toLatinDigits(name);
  name = name.replace(/([؀-ۿ])(\d)/g, "$1 $2");
  name = name.replace(/(\d)([؀-ۿ])/g, "$1 $2");

  // Spelled-out numbers → digits. Longest phrase first so "بیست و پنج" beats "بیست".
  const words = Object.keys(NUMBER_WORDS).sort((a, b) => b.length - a.length);
  for (const word of words) {
    // Only when the number qualifies a unit or a count — never inside an unrelated word.
    const pattern = new RegExp(
      `(^|\\s)${word}(?=\\s*(کیلو|گرم|لیتر|میلی|عددی|لایه|سی\\s*سی|$))`,
      "g",
    );
    name = name.replace(pattern, `$1${NUMBER_WORDS[word]}`);
  }

  for (const [pattern, replacement] of UNIT_ALIASES) name = name.replace(pattern, replacement);
  for (const [pattern, replacement] of EZAFE_FIXES) name = name.replace(pattern, replacement);
  // "چاشنی غذا گربه" — the ezafe rule above only covers a name-initial "غذا".
  name = name.replace(/غذا(?=\s+(سگ|گربه|بچه|توله))/g, "غذای");

  // "وزن ۱۰ کیلوگرم" / "حجم ۵۰۰ میلی‌لیتر" — the filler adds nothing to a title.
  name = name.replace(/(^|\s)(وزن|حجم)\s+(?=\d)/g, "$1");

  // Punctuation tidy-up
  name = name.replace(/\s*،\s*/g, "، ");
  name = name.replace(/\s*\(\s*/g, " (").replace(/\s*\)\s*/g, ") ");
  name = name.replace(/\s+/g, " ").replace(/\s*\.\s*$/, "").trim();

  return toPersianDigits(name);
}

/* ------------------------------------------------------------------ *
 * Slug generation
 * ------------------------------------------------------------------ */

/**
 * Persian → English keywords, in the order they should appear in a slug.
 *
 * Each group is scanned in order and every matched phrase is removed from the working text
 * before the next pattern runs, so "ماهی سالمون" yields `salmon` and not `salmon-fish`.
 * `multi: false` stops after the first hit (a product has one form, one grade).
 */
const KEYWORD_GROUPS = [
  // animal — a shampoo can legitimately be for both dogs and cats
  [
    [/بچه\s*گربه|کیتن/, "kitten"],
    [/توله\s*سگ|پاپی/, "puppy"],
    [/گربه/, "cat"],
    [/سگ/, "dog"],
    [/پرندگان|پرنده/, "bird"],
    [/اسب/, "horse"],
  ],
  // product form
  [
    [/کنسرو/, "canned"],
    // Must precede the bare "خشک" rule below, or milk powder is slugged as dry food.
    [/شیر\s*خشک/, "milk-powder"],
    [/غذای\s*خشک|خشک/, "dry-food"],
    [/غذای/, "food"],
    [/خاک\s*گربه|خاک/, "litter"],
    [/شامپو/, "shampoo"],
    [/اسپری/, "spray"],
    [/فوم/, "foam"],
    [/خمیر/, "paste"],
    [/پودر/, "powder"],
    [/اسنک\s*نواری/, "strip-snack"],
    [/تشویقی\s*مدادی/, "stick-treat"],
    [/تشویقی|اسنک/, "treat"],
    [/قلاده/, "collar"],
    [/لید/, "leash"],
    [/پرزگیر/, "lint-remover"],
    [/مسواک/, "toothbrush"],
    [/محلول\s*شستشو/, "cleanser"],
    [/پرفیوم|خوشبو\s*کننده|خوشبوکننده/, "perfume"],
    [/آنتی\s*پلاک|انتی\s*پلاک/, "anti-plaque"],
    [/زنجیر/, "chain"],
    [/چاشنی/, "topper"],
  ],
  // grade / line
  [
    [/اولترا\s*پرمیوم/, "ultra-premium"],
    [/سوپر\s*پرمیوم/, "super-premium"],
    [/پرمیوم/, "premium"],
    [/نچرال/, "natural"],
    [/پته/, "pate"],
  ],
  // life stage / condition
  [
    [/بالغ|ادالت/, "adult"],
    [/جونیور/, "junior"],
    [/عقیم\s*شده/, "neutered"],
    [/حمایتی/, "recovery"],
    [/رنال/, "renal"],
    [/indoor/i, "indoor"],
    [/گارد/, "guard"],
    [/میکس/, "mix"],
    [/پرشین/, "persian"],
    [/نژاد\s*بزرگ|لارج/, "large-breed"],
    [/نژاد\s*کوچک|اسمال|مینی/, "small-breed"],
    [/ضد\s*انگل/, "antiparasite"],
    [/ضد\s*حساسیت/, "hypoallergenic"],
    [/ضد\s*شوره/, "anti-dandruff"],
    [/کربن\s*اکتیو|کربن\s*دار/, "active-carbon"],
    [/معطر/, "scented"],
    [/ساده/, "plain"],
    [/تقویت\s*شده|غنی\s*شده/, "enriched"],
    [/چراغ\s*دار/, "led"],
    [/پلیسی/, "police"],
    [/گردنی/, "neck"],
    [/رولی/, "roll"],
    [/دوفاز/, "two-phase"],
    [/فمیلی/, "family"],
    [/ویتامینه|مولتی\s*ویتامین/, "multivitamin"],
    [/مینرال/, "mineral"],
    [/کلسیم/, "calcium"],
    [/اسید\s*آمینه|اسیدآمینه/, "amino-acid"],
    [/آرامبخش/, "calming"],
    [/مالت/, "malt"],
  ],
  // flavour / scent
  [
    [/سنبل\s*الطیب/, "valerian"],
    [/ماهی\s*سالمون|سالمون/, "salmon"],
    [/کدو\s*تنبل|کدو\s*حلوایی|کدو/, "pumpkin"],
    [/گوشت\s*خالص/, "pure-meat"],
    [/گوساله|گاو/, "beef"],
    [/بره/, "lamb"],
    [/بوقلمون/, "turkey"],
    [/سیرابی/, "tripe"],
    [/هزارلا/, "omasum"],
    [/روهاید/, "rawhide"],
    [/سنگدان/, "gizzard"],
    [/دل\s*مرغ/, "chicken-heart"],
    [/جگر\s*سفید/, "white-liver"],
    [/جگر\s*سیاه/, "black-liver"],
    [/جگر/, "liver"],
    [/تاندون/, "tendon"],
    [/طحال/, "spleen"],
    [/پاچه/, "trotter"],
    // Anchored: bare "گوش" is a substring of "گوشت" (meat) and "نای" of "نعنایی" (minty),
    // so without boundaries these mislabel a beef can as ear and a toothbrush as trachea.
    [/(^|\s)گوش(?=\s|$)/, "ear"],
    [/(^|\s)نای(?=\s|$)/, "trachea"],
    [/فیله/, "fillet"],
    [/کلیکا/, "kilka"],
    [/مرغ/, "chicken"],
    [/اردک/, "duck"],
    [/ماهی/, "fish"],
    [/گوشت/, "meat"],
    [/پنیر\s*بز/, "goat-cheese"],
    [/کلاژن/, "collagen"],
    [/کلم\s*بروکلی|بروکلی/, "broccoli"],
    [/آناناس/, "pineapple"],
    [/هویج/, "carrot"],
    [/سیب/, "apple"],
    [/توت\s*فرنگی/, "strawberry"],
    [/نارگیل/, "coconut"],
    [/فندق/, "hazelnut"],
    [/قهوه/, "coffee"],
    [/لوندر/, "lavender"],
    [/رزماری/, "rosemary"],
    [/نعنا|نعناع/, "mint"],
    [/هانی\s*و\s*میلک/, "honey-milk"],
    [/آرگان/, "argan"],
    [/عصاره/, "extract"],
    [/دافع\s*حشرات/, "insect-repellent"],
    [/گره\s*بازکن/, "detangler"],
    [/نرم\s*کننده/, "conditioner"],
    [/پوست\s*و\s*مو/, "skin-coat"],
    [/استخوان\s*و\s*دندان/, "bone-teeth"],
    [/مفاصل/, "joints"],
  ],
];

/** Pulls the size out of a name: "۱۰ کیلوگرم" → "10kg", "۴۰۰ گرم" → "400g". */
export function extractSize(name) {
  const text = toLatinDigits(name);
  const match = text.match(
    /(\d+(?:\.\d+)?)\s*(کیلوگرم|گرم|میلی‌?\s*لیتر|میلی‌?\s*گرم|لیتر|عددی|لایه)/,
  );
  if (!match) return null;

  const value = match[1].replace(/\.0+$/, "").replace(".", "-");
  const unit = match[2].replace(/‌/g, "").replace(/\s+/g, "");
  const unitMap = {
    "کیلوگرم": "kg",
    "گرم": "g",
    "میلیلیتر": "ml",
    "میلیگرم": "mg",
    "لیتر": "l",
    "عددی": "pcs",
    "لایه": "sheets",
  };
  const suffix = unitMap[unit];
  return suffix ? `${value}${suffix}` : null;
}

/**
 * Builds a keyword slug: `{brand}-{animal}-{form}-{grade}-{stage}-{flavours}-{size}`.
 * e.g. `celebone-dog-dry-food-large-breed-junior-10kg`.
 */
/** Groups that may contribute more than one keyword (index into KEYWORD_GROUPS). */
const MULTI_TOKEN_GROUPS = new Set([0, 3, 4]);

export function buildSlug(normalizedName, brandSlug, categorySlug) {
  const tokens = [];
  // Words already carried by the brand slug — "limoo-cat" must not produce "limoo-cat-cat-litter".
  const brandParts = new Set((brandSlug ?? "").split("-"));

  const push = (token) => {
    if (!token) return;
    const parts = token.split("-").filter((part) => !brandParts.has(part));
    const cleaned = parts.join("-");
    if (cleaned && !tokens.includes(cleaned)) tokens.push(cleaned);
  };

  if (brandSlug) tokens.push(brandSlug);

  let text = normalizedName;
  KEYWORD_GROUPS.forEach((group, groupIndex) => {
    const multi = MULTI_TOKEN_GROUPS.has(groupIndex);
    for (const [pattern, keyword] of group) {
      const match = text.match(pattern);
      if (!match) continue;
      push(keyword);
      // Consume the matched phrase so a shorter pattern cannot match its leftovers.
      text = text.replace(pattern, " ");
      if (!multi) break;
    }
  });

  // A category fallback keeps products whose name has no recognisable form word from
  // collapsing onto the brand alone.
  if (tokens.length <= 1 && categorySlug) push(categorySlug);

  const size = extractSize(normalizedName);
  if (size) push(size);

  // For accessories the model code is the only thing separating one product from the next
  // ("لید چاپی مدل ۱۶۰۵"), so it has to survive into the slug.
  const model = toLatinDigits(normalizedName).match(/مدل\s*([A-Za-z0-9-]+)/);
  if (model) push(model[1].toLowerCase());

  const slug = tokens
    .join("-")
    .toLowerCase()
    .replace(/[^a-z0-9-]/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  return slug || null;
}

/** Appends -2, -3 … to a slug that is already taken. */
export function makeUnique(slug, taken) {
  if (!taken.has(slug)) {
    taken.add(slug);
    return slug;
  }
  let index = 2;
  while (taken.has(`${slug}-${index}`)) index++;
  const unique = `${slug}-${index}`;
  taken.add(unique);
  return unique;
}

/** Judgement calls a human should look at rather than the script deciding silently. */
export function reviewNotes(originalName, normalizedName) {
  const notes = [];
  if (/شامپو|اسپری|فوم|محلول|پرفیوم/.test(normalizedName) && /میلی‌گرم/.test(normalizedName)) {
    notes.push("واحد مشکوک: مایع با «میلی‌گرم» — احتمالاً باید «میلی‌لیتر» باشد");
  }
  if (!extractSize(normalizedName)) notes.push("بدون وزن/حجم در نام");
  if (/سلبن/.test(normalizedName) && /سلین/.test(originalName)) {
    notes.push("املای برند از «سلین» به «سلبن» یکسان شد");
  }
  return notes;
}
