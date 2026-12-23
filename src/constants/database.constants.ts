export const MAX_ID = 2_147_483_647; // PostgreSQL INTEGER upper bound
export const MEMBER_ROW_COLUMNS = `
    company_members.id, 
    company_members.status,
    company_members.company_id AS "companyId",
    company_members.user_id AS "userId",
    company_members.invited_at AS "invitedAt",
    company_members.expires_at AS "expiresAt",
    company_members.joined_at AS "joinedAt"
`;
export const COMPANIES_ROW_COLUMNS = `
    companies.id,
    companies.name,
    companies.owner_id AS "ownerId",
    companies.max_members AS "maxMembers",
    companies.created_at AS "createdAt"
`;