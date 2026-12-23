import { getPool } from "#database/pool";
import AppError from "#errors/app-error";
import { DatabaseQueryError } from "#errors/database-errors";
import type { TransactionCallback } from "#types/Transaction-callback";
import { logger } from "#utils/logger";

export async function withTransaction<T>(callback: TransactionCallback<T>): Promise<T> {
    const pool = await getPool();
    const client = await pool.connect();

    const startedAt = Date.now();

    try {
        await client.query("BEGIN");

        const result = await callback(client);

        await client.query("COMMIT");

        const durationMs = Date.now() - startedAt;
        logger.debug({ durationMs }, "Transaction committed");
        
        return result;

    } catch (err) {
        await client.query("ROLLBACK");

        const message = err instanceof Error ? err.message : String(err);

        logger.error({ err }, "Transaction rolled back");
        if (err instanceof AppError) {
            throw err;
        } else {
            throw new DatabaseQueryError(`DATABASE_TRANSACTION_ERROR: ${message}`);
        }
    } finally {
        client.release();
    }
}