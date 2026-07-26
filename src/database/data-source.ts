import { config as loadEnv } from "dotenv";
import { DataSource } from "typeorm";
import { buildDataSourceOptions } from "./data-source-options";

// Same precedence as AppModule's ConfigModule (.env.local wins over .env).
// dotenv never overwrites variables already present in process.env, so
// `DB_HOST=... npm run migration:run` can still target another database.
loadEnv({ path: ".env.local" });
loadEnv({ path: ".env" });

/**
 * DataSource used by the TypeORM CLI (migration:generate / run / revert / show).
 * The app itself does not import this file; it builds its own DataSource from
 * buildDataSourceOptions() through TypeOrmModule.
 */
export default new DataSource(buildDataSourceOptions());
