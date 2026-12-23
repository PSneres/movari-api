import type { CompanyMemberInfo, InvitationLookup, UpdateInvitationInput } from "./invitation.types.js";
import type { QueryOptions } from "#types/QueryOptions";

import { getPool } from "#database/pool";
import { MEMBER_ROW_COLUMNS } from "#constants/database.constants";
import { DatabaseError } from "#errors/database-errors";

const MEMBER_INFO_ROW_COLUMNS = `${MEMBER_ROW_COLUMNS}, companies.name AS "companyName"`;

export async function findAllInvitations(userId: number): Promise<CompanyMemberInfo[]> {
    const db = await getPool();

    const { rows } = await db.query<CompanyMemberInfo>(`
        SELECT ${MEMBER_INFO_ROW_COLUMNS} FROM company_members
        JOIN companies ON company_members.company_id = companies.id
        WHERE 
            user_id = $1
            AND expires_at > clock_timestamp()
            AND status = 'PENDING'
        ORDER BY invited_at ASC, id ASC;
        `,
        [userId]
    );

    return rows;
}

export async function findInvitationById(invitationId: number, { client, forUpdate }: QueryOptions = {}): Promise<InvitationLookup | null> {
    const db = client ?? await getPool();

    const { rows } = await db.query<InvitationLookup>(`
        SELECT ${MEMBER_INFO_ROW_COLUMNS},
        COALESCE(company_members.expires_at <= clock_timestamp(), FALSE) AS expired
        FROM company_members
        JOIN companies ON company_members.company_id = companies.id
        WHERE company_members.id = $1
        ${forUpdate ? "FOR UPDATE OF company_members": ""}
        `,
        [invitationId]
    );

    return rows[0] ?? null;
}

export async function updateInvitationById({ invitationId }: UpdateInvitationInput, { client }: QueryOptions = {}): Promise<CompanyMemberInfo> {
    if (!client) {
        throw new DatabaseError("Invitation update requires a transaction client.");
    }

    const { rows } = await client.query<CompanyMemberInfo>(
        `UPDATE company_members
        SET
            status = 'ACCEPTED',
            joined_at = clock_timestamp(),
            expires_at = NULL
        WHERE id = $1
        RETURNING 
        ${MEMBER_ROW_COLUMNS},
        (SELECT name FROM companies WHERE id = company_id) AS "companyName"`,
        [invitationId]
    );

    const data = rows[0];

    if (!data) throw new DatabaseError("Invitation update returned no data");

    return data;
}