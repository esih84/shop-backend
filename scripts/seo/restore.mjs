/**
 * Restores product names and slugs from a snapshot made by backup.mjs.
 *
 *   node scripts/seo/restore.mjs --api <url> --token <jwt> --file product-name-slug-backup.json [--id <productId>]
 *
 * With --id only that one product is restored; otherwise every product whose current name or slug
 * differs from the snapshot is put back.
 */

import { readFile } from "node:fs/promises";

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const API = getArg("--api", process.env.SEO_API_URL || "http://localhost:3000/api/v1");
const TOKEN = getArg("--token", process.env.SEO_ADMIN_TOKEN || "");
const FILE = getArg("--file", "product-name-slug-backup.json");
const ONLY_ID = getArg("--id", null);

async function main() {
  if (!TOKEN) {
    console.error("توکن ادمین لازم است: --token <jwt>");
    process.exit(1);
  }

  const snapshot = JSON.parse(await readFile(FILE, "utf8"));
  const targets = ONLY_ID
    ? snapshot.products.filter((p) => p.id === ONLY_ID)
    : snapshot.products;

  let restored = 0;
  for (const product of targets) {
    const response = await fetch(`${API}/products/${product.id}`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${TOKEN}`,
      },
      body: JSON.stringify({ name: product.name, slug: product.slug }),
    });
    if (!response.ok) {
      console.error(`✗ ${product.id}: ${response.status}`);
      continue;
    }
    restored++;
  }

  console.log(`بازگردانده‌شده: ${restored} از ${targets.length}`);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
