import dataSource from "./data-source";

/**
 * Production migration runner. Compiled to dist/database/migrate.js and executed
 * before the API starts, so a freshly pulled image always brings the schema up to
 * date without the source tree being present on the server.
 *
 * A session-level advisory lock serializes concurrent boots: if two containers
 * start at once, the second waits for the first to finish instead of both trying
 * to apply the same migration.
 */
const LOCK_KEY = 8271340155;

async function main(): Promise<void> {
  await dataSource.initialize();
  try {
    await dataSource.query("SELECT pg_advisory_lock($1)", [LOCK_KEY]);
    try {
      const applied = await dataSource.runMigrations({ transaction: "each" });
      if (applied.length === 0) {
        console.log("[migrate] schema already up to date");
      } else {
        for (const m of applied) console.log(`[migrate] applied ${m.name}`);
      }
    } finally {
      await dataSource.query("SELECT pg_advisory_unlock($1)", [LOCK_KEY]);
    }
  } finally {
    await dataSource.destroy();
  }
}

main().catch((err) => {
  console.error("[migrate] failed:", err);
  process.exit(1);
});
