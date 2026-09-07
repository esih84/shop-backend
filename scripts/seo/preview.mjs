/**
 * Read-only preview of the product name/slug clean-up.
 *
 * Writes nothing to the database — it fetches the catalogue, runs the rules in ./normalize.mjs
 * and produces a CSV to review plus a short summary on stdout. Run apply.mjs only after the CSV
 * has been checked.
 *
 *   node scripts/seo/preview.mjs [--api http://localhost:3000/api/v1] [--out preview.csv]
 */

import { writeFile } from "node:fs/promises";
import {
  normalizeName,
  buildSlug,
  makeUnique,
  reviewNotes,
} from "./normalize.mjs";

const args = process.argv.slice(2);
const getArg = (flag, fallback) => {
  const index = args.indexOf(flag);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const API = getArg("--api", process.env.SEO_API_URL || "http://localhost:3000/api/v1");
const OUT = getArg("--out", "product-name-slug-preview.csv");
const PAGE_SIZE = 100;

async function fetchAllProducts() {
  const products = [];
  for (let page = 1; page <= 100; page++) {
    const response = await fetch(`${API}/products?page=${page}&limit=${PAGE_SIZE}`);
    if (!response.ok) {
      throw new Error(`GET /products page ${page} failed: ${response.status}`);
    }
    const body = await response.json();
    const batch = body?.data?.data ?? [];
    products.push(...batch);
    if (batch.length < PAGE_SIZE) break;
  }
  return products;
}

/** RFC4180 escaping — product names contain commas and Persian quotes. */
function csvCell(value) {
  const text = String(value ?? "");
  return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

async function main() {
  const products = await fetchAllProducts();
  console.log(`محصولات دریافت‌شده: ${products.length}`);

  const takenSlugs = new Set();
  const rows = products.map((product) => {
    const proposedName = normalizeName(product.name);
    const baseSlug = buildSlug(
      proposedName,
      product.brand?.slug,
      product.category?.slug,
    );
    const proposedSlug = baseSlug
      ? makeUnique(baseSlug, takenSlugs)
      : product.slug;

    const notes = reviewNotes(product.name, proposedName);
    if (baseSlug && proposedSlug !== baseSlug) {
      // Two products reduced to the same keywords — usually the same item entered twice.
      notes.push(`اسلاگ تکراری با «${baseSlug}» — احتمال محصول تکراری در کاتالوگ`);
    }

    return {
      id: product.id,
      currentName: product.name,
      proposedName,
      nameChanged: proposedName !== product.name,
      currentSlug: product.slug,
      proposedSlug,
      slugChanged: proposedSlug !== product.slug,
      notes: notes.join(" | "),
    };
  });

  const header = [
    "id",
    "نام فعلی",
    "نام پیشنهادی",
    "نام تغییر کرد",
    "اسلاگ فعلی",
    "اسلاگ پیشنهادی",
    "اسلاگ تغییر کرد",
    "نکته برای بررسی",
  ];
  const csv = [
    header.join(","),
    ...rows.map((row) =>
      [
        row.id,
        row.currentName,
        row.proposedName,
        row.nameChanged ? "بله" : "خیر",
        row.currentSlug,
        row.proposedSlug,
        row.slugChanged ? "بله" : "خیر",
        row.notes,
      ]
        .map(csvCell)
        .join(","),
    ),
  ].join("\r\n");

  // BOM so Excel opens the Persian text in the right encoding.
  await writeFile(OUT, `﻿${csv}`, "utf8");

  const nameChanges = rows.filter((r) => r.nameChanged).length;
  const slugChanges = rows.filter((r) => r.slugChanged).length;
  const flagged = rows.filter((r) => r.notes);
  const collisions = rows.filter((r) => r.notes.includes("اسلاگ تکراری"));

  console.log(`نام‌های تغییریافته: ${nameChanges}`);
  console.log(`اسلاگ‌های تغییریافته: ${slugChanges}`);
  console.log(`نیازمند بررسی دستی: ${flagged.length}`);
  console.log(`اسلاگ تکراری (احتمال محصول تکراری): ${collisions.length}`);
  console.log(`\nفایل خروجی: ${OUT}`);

  console.log("\n— ۱۰ نمونه —");
  for (const row of rows.filter((r) => r.nameChanged).slice(0, 10)) {
    console.log(`  ${row.currentName}\n→ ${row.proposedName}`);
    console.log(`  ${row.currentSlug} → ${row.proposedSlug}\n`);
  }
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
