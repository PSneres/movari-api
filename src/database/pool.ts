import { Pool } from "pg";
import { getDatabaseUrl } from "#env";
import { registerPoolEvents } from "./events";

let pool: Pool;

export async function getPool({ silence=false } = {}): Promise<Pool> {
  if (!pool) {
    pool = new Pool({
      connectionString: getDatabaseUrl(),
      connectionTimeoutMillis: 5000,
    });

    registerPoolEvents(pool);

    if (!silence) console.log("Pool created successfully.");
  }
  return pool;
}