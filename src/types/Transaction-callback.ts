import type { PoolClient } from "pg";
import type { Result } from "./Result";

export type TransactionCallback<T> = (client: PoolClient) => Promise<Result<T>>;