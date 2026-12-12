import { DatabaseError } from "#errors/database-errors";
import { Pool } from "pg";

export function registerPoolEvents(pool: Pool) {
  pool.on("error", (err: Error) => {
        throw new DatabaseError(`DATABASE_POOL_ERROR: ${err.message}`);
  });
}