import { logger } from "#utils/logger";
import type { Pool } from "pg";

export function registerPoolEvents(pool: Pool) {
  pool.on("error", (err: Error) => {
      logger.error({ err }, "Unexpected PostgreSQL pool error")
  });
}