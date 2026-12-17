import { Pool } from "pg";
import { getDatabaseUrl } from "#env";
import { registerPoolEvents } from "./events.js";
import { logger } from "#utils/logger";

let pool: Pool;

export async function getPool(): Promise<Pool> {
  if (!pool) {
    pool = new Pool({
      connectionString: getDatabaseUrl(),
      connectionTimeoutMillis: 5000,
    });

    registerPoolEvents(pool);

    const { host, database } = pool.options;

    logger.info({ host, database }, "Database pool created")
  }
  return pool;
}