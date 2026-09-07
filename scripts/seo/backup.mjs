/**
 * Snapshots every product's current name and slug so the rename can be undone.
 *
 *   node scripts/seo/backup.mjs --api <url> --out product-name-slug-backup.json
 *
 * Restore is the same JSON fed back through apply-restore (or by hand): the file keeps the exact
 * pre-change values keyed by product id.
 */

import { writeFile } from "node:fs/promises";

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const API = getArg("--api", process.env.SEO_API_URL || "http://localhost:3000/api/v1");
const OUT = getArg("--out", "product-name-slug-backup.json");
const PAGE_SIZE = 100;

async function main() {
  const products = [];
  for (let page = 1; page <= 100; page++) {
    const response = await fetch(`${API}/products?page=${page}&limit=${PAGE_SIZE}`);
    if (!response.ok) throw new Error(`GET /products page ${page}: ${response.status}`);
    const batch = (await response.json())?.data?.data ?? [];
    products.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }

  const snapshot = {
    takenAt: new Date().toISOString(),
    api: API,
    products: products.map((p) => ({ id: p.id, name: p.name, slug: p.slug })),
  };

  await writeFile(OUT, `${JSON.stringify(snapshot, null, 2)}\n`, "utf8");
  console.log(`پشتیبان ${snapshot.products.length} محصول ذخیره شد: ${OUT}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
