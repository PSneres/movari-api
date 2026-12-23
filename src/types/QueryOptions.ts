import type { PoolClient } from "pg";

export interface QueryOptions {
    forUpdate?: boolean;
    client?: PoolClient;
}