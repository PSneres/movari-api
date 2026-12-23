import type { Company } from "#types/Company";
import type { QueryOptions } from "#types/QueryOptions";
import type { CompanyMemberInput, CompanyMemberWithExpiry, CompanyWithRole, CreateCompanyInput } from "./companies.types.js";
import type { CompanyMember } from "#types/CompanyMember";
import { getPool } from "#database/pool";
import { DatabaseError } from "#errors/database-errors";
import { MEMBER_INVITE_TTL_MS } from "./companies.constants.js";
import { COMPANIES_ROW_COLUMNS, MEMBER_ROW_COLUMNS } from "#constants/database.constants";



export async function insertCompany({ ownerId, name }: CreateCompanyInput, { client }: QueryOptions = {}): Promise<Company>  {
    const db = client ??  await getPool();

    const { rows } = await db.query<Company>(
        `INSERT INTO companies(owner_id, name)
        VALUES ($1, $2)
        RETURNING ${COMPANIES_ROW_COLUMNS}`,
        [ownerId, name]
    );

     const data = rows[0];
    
    if (!data) throw new DatabaseError("Company insertion returned no data.");

    return data;
}
export async function countCompanies(ownerId: number, { client }: QueryOptions = {}): Promise<number> {
    const db = client ?? await getPool();

    const { rows } = await db.query(`
        SELECT COUNT(*) FROM companies 
        WHERE owner_id = $1`,
        [ownerId]
    );

    return Number(rows[0].count);
}

export async function findCompanyById(id: number,  { client, forUpdate }: QueryOptions = {}): Promise<Company | null> {
    const db = client ?? await getPool();

    const { rows } = await db.query<Company>(`
        SELECT ${COMPANIES_ROW_COLUMNS} FROM companies
        WHERE id = $1
        ${forUpdate ? "FOR UPDATE" : ""}`,
        [id]
    );

    return rows[0] ?? null
}

export async function findAllCompanies(userId: number): Promise<CompanyWithRole[]> {
    const db = await getPool();

    const { rows } = await db.query<CompanyWithRole>(`
        SELECT ${COMPANIES_ROW_COLUMNS},
            CASE
                WHEN companies.owner_id = $1 THEN 'OWNER'
                ELSE 'MEMBER'
            END AS role
        FROM companies
        LEFT JOIN company_members cm
            ON cm.company_id = companies.id
            AND cm.user_id = $1
            AND cm.status = 'ACCEPTED'
        WHERE companies.owner_id = $1 OR cm.user_id IS NOT NULL
        ORDER BY companies.created_at ASC, companies.id ASC`,
        [userId]
    );

    return rows;
}

export async function findCompanyForUser({ companyId, userId }: CompanyMemberInput, { client }: QueryOptions = {}): Promise<CompanyWithRole | null> {
    const db = client ?? await getPool();

    const { rows } = await db.query<CompanyWithRole>(`
        SELECT ${COMPANIES_ROW_COLUMNS},
            CASE
                WHEN companies.owner_id = $2 THEN 'OWNER'
                ELSE 'MEMBER'
            END AS role
        FROM companies
        LEFT JOIN company_members cm
            ON cm.company_id = companies.id
            AND cm.user_id = $2
            AND cm.status = 'ACCEPTED'
        WHERE companies.id = $1
            AND (companies.owner_id = $2 OR cm.user_id IS NOT NULL)`,
        [companyId, userId]
    );

    return rows[0] ?? null;
}

export async function deleteCompanyById(id: number, { client }: QueryOptions = {}): Promise<void> {
    if (!client) {
        throw new DatabaseError("Company deletion requires a transaction client.");
    }

   const queries = [
        "DELETE FROM stock_movement_items WHERE company_id = $1",
        "UPDATE stock_movements SET original_movement_id = NULL WHERE company_id = $1",
        "DELETE FROM stock_movements WHERE company_id = $1",
        "DELETE FROM products WHERE company_id = $1",
        "DELETE FROM categories WHERE company_id = $1",
        "DELETE FROM company_members WHERE company_id = $1"
    ];

    for (const query of queries) {
        await client.query(query, [id]);
    }

    const { rowCount } = await client.query(
        "DELETE FROM companies WHERE id = $1",
        [id]
    );

    if (rowCount !== 1) {
        throw new DatabaseError("Company deletion affected no rows.");
    }
}

export async function updateCompanyById({ id, name }: { id: number; name: string }, { client }: QueryOptions = {}): Promise<Company> {
    if (!client) {
        throw new DatabaseError("Company update requires a transaction client.");
    }

    const { rows } = await client.query<Company>(`
        UPDATE companies
        SET name = $2
        WHERE id = $1
        RETURNING ${COMPANIES_ROW_COLUMNS}`,
        [id, name]
    );

    const data = rows[0];
    
    if (!data) throw new DatabaseError("Company update returned no data.");

    return data;
}

export async function countMembers(companyId: number, { client }: QueryOptions = {}): Promise<number> {
    const db = client ?? await getPool();

    const { rows } = await db.query(`
        SELECT COUNT(*) FROM company_members 
        WHERE company_id = $1 AND (status = 'ACCEPTED' OR expires_at > clock_timestamp())`,
        [companyId]
    );

    return Number(rows[0].count);
}

export async function insertCompanyMember({ companyId, userId }: CompanyMemberInput, { client }:  QueryOptions = {}): Promise<CompanyMember> {
    if (!client) {
        throw new DatabaseError("Company Member insertion requires a transaction client.");
    }

    const { rows } = await client.query<CompanyMember>(`
        INSERT INTO company_members(company_id, user_id, expires_at)
        VALUES ($1, $2, clock_timestamp() + INTERVAL '${MEMBER_INVITE_TTL_MS} milliseconds')
        RETURNING ${MEMBER_ROW_COLUMNS}`,
        [companyId, userId],
    );

    const data = rows[0];

    if (!data) throw new DatabaseError("Company member insertion returned no data.");

    return data;
}

export async function findCompanyMember({ companyId, userId }: CompanyMemberInput, { client, forUpdate }: QueryOptions = {}): Promise<CompanyMemberWithExpiry | null> { 
    const db = client ?? await getPool();

    const { rows } = await db.query<CompanyMemberWithExpiry>(`
        SELECT ${MEMBER_ROW_COLUMNS}, COALESCE(expires_at <= clock_timestamp(), FALSE) AS expired FROM company_members
        WHERE company_id = $1 AND user_id = $2
        ${forUpdate ? "FOR UPDATE" : ""}`, 
        [companyId, userId]
    );

    return rows[0] ?? null;
}

export async function findAllMembers({ companyId, userId }: CompanyMemberInput): Promise<CompanyMember[]>  {
    const db = await getPool();

    const { rows } = await db.query<CompanyMember>(`
        SELECT ${MEMBER_ROW_COLUMNS}
        FROM company_members
        JOIN companies c ON c.id = company_members.company_id
        WHERE
            company_members.company_id = $1
            AND (
                c.owner_id = $2
                OR (
                    company_members.status = 'ACCEPTED'
                    AND EXISTS (
                        SELECT 1
                        FROM company_members cm
                        WHERE cm.company_id = $1
                        AND cm.user_id = $2
                        AND cm.status = 'ACCEPTED'
                    )
                )
            )
        ORDER BY company_members.invited_at ASC, company_members.id ASC
        `,
        [companyId, userId]
    );

    return rows;
}

export async function removeCompanyMember({ companyId, userId }: CompanyMemberInput, { client }: QueryOptions = {}): Promise<void> {
    if (!client) {
        throw new DatabaseError("Company Member deletion requires a transaction client.");
    }

    const { rowCount } = await client.query(
        `DELETE FROM company_members 
        WHERE company_id = $1 AND user_id = $2`, 
        [companyId, userId]
    );

    if (rowCount !== 1) {
        throw new DatabaseError("Company member deletion affected no rows.");
    }
}
