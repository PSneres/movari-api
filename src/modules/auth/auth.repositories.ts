import { getPool } from "#database/pool";
import { DatabaseError } from "#errors/database-errors";
import type { QueryOptions } from "#types/QueryOptions";
import type { UserRow } from "./auth.types.js";

export const USER_ROW_COLUMNS = `
    id,
    name,
    email,
    max_companies AS "maxCompanies",
    email_verified_at AS "emailVerifiedAt",
    created_at AS "createdAt",
    password_hash AS "passwordHash",
    password_changed_at AS "passwordChangedAt"
`;

export async function insertUser(name: string, email: string, passwordHash: string): Promise<UserRow> {
    const pool = await getPool();

    const { rows }  = await pool.query<UserRow>(
        `INSERT INTO users (name, email, password_hash) VALUES ($1, $2, $3)
        RETURNING ${USER_ROW_COLUMNS}`, 
        [name, email, passwordHash]
    );

    const data = rows[0];

    if (!data) throw new DatabaseError("User insertion returned no data.");

    return data;
}

export async function findUserByEmail(email: string): Promise<UserRow | null> {
    const pool = await getPool();

    const { rows } = await pool.query<UserRow>(
        `SELECT ${USER_ROW_COLUMNS} FROM users
        WHERE email = $1`,
        [email]
    );

    return rows[0] ?? null;
}

export async function findUserById(id: number, { client, forUpdate }: QueryOptions = {}): Promise<UserRow | null> {
    const db = client ?? await getPool();

    const { rows } = await db.query<UserRow>(
        `SELECT ${USER_ROW_COLUMNS} FROM users
        WHERE id = $1
        ${forUpdate ? "FOR UPDATE" : ""}`,
        [id]
    );

    return rows[0] ?? null;
}
