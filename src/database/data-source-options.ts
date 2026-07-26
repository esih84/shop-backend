import { join } from "path";
import { DataSourceOptions } from "typeorm";
import { entities } from "./entities";

/**
 * Builds the Postgres connection options shared by the app and the migration CLI.
 *
 * `synchronize` is pinned off — the schema is owned by the migrations, in every
 * environment. The migrations glob uses __dirname so it resolves under ts-node
 * (src/database/migrations/*.ts) and inside the built image
 * (dist/database/migrations/*.js) without any extra configuration.
 */
export function buildDataSourceOptions(): DataSourceOptions {
  return {
    type: "postgres",
    host: process.env.DB_HOST || "localhost",
    port: parseInt(process.env.DB_PORT || "5432", 10),
    username: process.env.DB_USERNAME || "postgres",
    password: process.env.DB_PASSWORD || "postgres",
    database: process.env.DB_NAME || "ecommerce_db",
    poolSize: parseInt(process.env.DB_POOL_SIZE || "10", 10),
    entities,
    migrations: [join(__dirname, "migrations", "*.{ts,js}")],
    migrationsTableName: "migrations",
    synchronize: false,
    // Internal (containerized) Postgres usually has no SSL; enabled only when DB_SSL=true.
    ssl: process.env.DB_SSL === "true" ? { rejectUnauthorized: false } : false,
  };
}
