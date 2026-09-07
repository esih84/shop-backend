/**
 * Applies the name/slug clean-up previewed by preview.mjs.
 *
 * WRITES TO THE DATABASE. Run preview.mjs first and read the CSV. Nothing happens without
 * --confirm, and the old→new slug map is written out so the frontend can 301 the old URLs.
 *
 *   node scripts/seo/apply.mjs --api http://localhost:3000/api/v1 --token <admin-jwt> --confirm
 *
 * Only `name` and `slug` are sent. ProductsService.update() patches just the fields it receives,
 * so nothing else on the product is touched.
 */

import { readFile, writeFile } from "node:fs/promises";
import { normalizeName, buildSlug, makeUnique } from "./normalize.mjs";

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};
const has = (flag) => args.includes(flag);

const API = getArg("--api", process.env.SEO_API_URL || "http://localhost:3000/api/v1");
const TOKEN = getArg("--token", process.env.SEO_ADMIN_TOKEN || "");
const REDIRECTS_OUT = getArg(
  "--redirects",
  "../shop_front/shared/config/product-slug-redirects.json",
);
const CONFIRM = has("--confirm");
/**
 * Snapshot from backup.mjs. The redirect map is built from the ORIGINAL slugs recorded there,
 * not from what this particular run changed — otherwise a resumed run (where earlier products
 * are already renamed and get skipped) would emit an incomplete map.
 */
const BACKUP = getArg("--backup", null);
/** Stop after N updates — for a trial run before committing to the whole catalogue. */
const LIMIT = Number(getArg("--limit", "0")) || Infinity;
const PAGE_SIZE = 100;

/** Retries a request a few times — a single dropped connection should not abort a long run. */
async function fetchWithRetry(url, options, attempts = 4) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    try {
      return await fetch(url, options);
    } catch (error) {
      lastError = error;
      await new Promise((resolve) => setTimeout(resolve, 1000 * attempt));
    }
  }
  throw lastError;
}

async function fetchAllProducts() {
  const products = [];
  for (let page = 1; page <= 100; page++) {
    const response = await fetchWithRetry(`${API}/products?page=${page}&limit=${PAGE_SIZE}`);
    if (!response.ok) throw new Error(`GET /products page ${page}: ${response.status}`);
    const batch = (await response.json())?.data?.data ?? [];
    products.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return products;
}

async function main() {
  if (!CONFIRM) {
    console.error("بدون --confirm چیزی نوشته نمی‌شود. اول preview.mjs را اجرا و CSV را بررسی کن.");
    process.exit(1);
  }
  if (!TOKEN) {
    console.error("توکن ادمین لازم است: --token <jwt>");
    process.exit(1);
  }

  const products = await fetchAllProducts();
  const takenSlugs = new Set();
  const redirects = [];

  // id → slug as it was before any rename, so resumed runs still produce a complete map.
  const originalSlugs = new Map();
  if (BACKUP) {
    const snapshot = JSON.parse(await readFile(BACKUP, "utf8"));
    for (const entry of snapshot.products) originalSlugs.set(entry.id, entry.slug);
  }

  let updated = 0;
  let skipped = 0;
  const failures = [];

  for (const product of products) {
    const name = normalizeName(product.name);
    const base = buildSlug(name, product.brand?.slug, product.category?.slug);
    const slug = base ? makeUnique(base, takenSlugs) : product.slug;

    // Recorded for every product, whether or not this run is the one that renamed it.
    const originalSlug = originalSlugs.get(product.id) ?? product.slug;
    if (slug !== originalSlug) {
      redirects.push({ source: `/product/${originalSlug}`, destination: `/product/${slug}` });
    }

    if (name === product.name && slug === product.slug) {
      skipped++;
      continue;
    }

    const response = await fetchWithRetry(`${API}/products/${product.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({ name, slug }),
    });

    if (!response.ok) {
      failures.push({ id: product.id, status: response.status, name: product.name });
      continue;
    }

    updated++;
    console.log(`✓ ${product.slug} → ${slug}`);
    if (updated >= LIMIT) {
      console.log(`\n— توقف در سقف --limit ${LIMIT} —`);
      break;
    }
  }

  // On a partial run the map would be incomplete, so it is only written for a full pass.
  if (updated < LIMIT) {
    await writeFile(REDIRECTS_OUT, `${JSON.stringify(redirects, null, 2)}\n`, "utf8");
  } else {
    console.log("اجرای ناقص — نقشه‌ی ریدایرکت نوشته نشد.");
  }

  console.log(`\nبه‌روزرسانی‌شده: ${updated}`);
  console.log(`بدون تغییر: ${skipped}`);
  console.log(`ناموفق: ${failures.length}`);
  for (const failure of failures) {
    console.log(`  ✗ ${failure.status} — ${failure.name}`);
  }
  console.log(`\nنقشه‌ی ریدایرکت (${redirects.length} مورد): ${REDIRECTS_OUT}`);
  console.log("فرانت‌اند را دوباره build کن تا ریدایرکت‌های ۳۰۱ فعال شوند.");
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
