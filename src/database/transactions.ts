import { getPool } from "#database/pool";
import { DatabaseQueryError } from "#errors/database-errors";
import type { TransactionCallback } from "#types/Transaction-callback";
import type { Result } from "#types/Result";

export async function withTransaction<T>(callback: TransactionCallback<T>): Promise<Result<T>> {
    const pool = await getPool();
    const client = await pool.connect();

    try {
        await client.query("BEGIN");

        const result = await callback(client);

        if (!result.success) {
            await client.query("ROLLBACK");
            return result;
        }

        await client.query("COMMIT");
        return result;

    } catch (err) {
        await client.query("ROLLBACK");

        const message = err instanceof Error ? err.message : String(err);

        throw new DatabaseQueryError(`DATABASE_TRANSACTION_ERROR: ${message}`);
    } finally {
        client.release();
    }
}