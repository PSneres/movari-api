import type { PoolClient } from "pg";
import type { Result } from "./Result.js";

export type TransactionCallback<T> = (client: PoolClient) => Promise<Result<T>>;