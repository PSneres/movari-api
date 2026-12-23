import type { PoolClient } from "pg";

export type TransactionCallback<T> = (client: PoolClient) => Promise<T>;