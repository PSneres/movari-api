import { randomUUID } from "node:crypto";

import { getPool } from "../../src/database/pool";
import { DatabaseQueryError } from "../../src/errors/database-errors";
import { ConflictError } from "../../src/errors/http-errors";
import { withTransaction } from "../../src/database/transactions";

describe("withTransaction", () => {
  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  it("returns the callback result and commits", async () => {
    const result = await withTransaction(async (client) => {
      const { rows } = await client.query<{ value: number }>("SELECT 7 AS value");
      return rows[0]?.value;
    });

    expect(result).toBe(7);
  });

  it("rolls back and rethrows AppError subclasses unchanged", async () => {
    const email = `transaction-${randomUUID()}@movari.test`;
    const conflict = new ConflictError("Conflict inside transaction");

    await expect(
      withTransaction(async (client) => {
        await client.query(
          "INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)",
          ["Transaction User", email, "hash"],
        );
        throw conflict;
      }),
    ).rejects.toBe(conflict);

    const pool = await getPool();
    const { rowCount } = await pool.query("SELECT 1 FROM users WHERE email = $1", [email]);

    expect(rowCount).toBe(0);
  });

  it("wraps non-AppError failures in DatabaseQueryError with the original message", async () => {
    const promise = withTransaction(async () => {
      throw new TypeError("unexpected failure");
    });

    await expect(promise).rejects.toBeInstanceOf(DatabaseQueryError);
    await expect(promise).rejects.toMatchObject({
      message: "DATABASE_TRANSACTION_ERROR: unexpected failure",
    });
  });

  it("wraps database errors thrown by queries in DatabaseQueryError", async () => {
    const promise = withTransaction(async (client) => {
      await client.query("SELECT * FROM table_that_does_not_exist");
    });

    await expect(promise).rejects.toBeInstanceOf(DatabaseQueryError);
    await expect(promise).rejects.toMatchObject({
      code: "DATABASE_QUERY_ERROR",
      message: expect.stringContaining("DATABASE_TRANSACTION_ERROR:"),
    });
  });
});
