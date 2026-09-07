/**
 * Mints a short-lived admin access token for the maintenance scripts.
 *
 * Normal login is phone + SMS OTP, which is not usable from a script. The JWT strategy accepts a
 * Bearer token as a fallback and only checks that `sub` is an active user, so this signs a token
 * for an existing admin with the same secret the API uses. It reads .env and prints the token —
 * nothing else.
 *
 *   node scripts/seo/admin-token.mjs
 */

import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const require = createRequire(import.meta.url);
const jwt = require("jsonwebtoken");
const { Client } = require("pg");

const here = dirname(fileURLToPath(import.meta.url));
const backendRoot = join(here, "..", "..");

/** Minimal .env reader — later keys win, matching dotenv's behaviour within one file. */
async function loadEnv() {
  const text = await readFile(join(backendRoot, ".env"), "utf8");
  const env = {};
  for (const line of text.split(/\r?\n/)) {
    const match = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)$/);
    if (!match) continue;
    env[match[1]] = match[2].trim().replace(/^["']|["']$/g, "");
  }
  return env;
}

async function main() {
  const env = await loadEnv();

  const client = new Client({
    host: env.DB_HOST,
    port: Number(env.DB_PORT || 5432),
    user: env.DB_USERNAME,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  });
  await client.connect();

  const { rows } = await client.query(
    `SELECT id, phone FROM users WHERE role = 'admin' AND is_active = true LIMIT 1`,
  );
  await client.end();

  if (!rows.length) {
    console.error("هیچ کاربر ادمین فعالی پیدا نشد.");
    process.exit(1);
  }

  const admin = rows[0];
  const token = jwt.sign(
    { sub: admin.id, phone: admin.phone, role: "admin" },
    env.JWT_SECRET || "secret",
    { expiresIn: "1h" },
  );

  console.log(token);
}

main().catch((error) => {
  console.error(error.message);
  process.exit(1);
});
