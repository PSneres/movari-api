import type { Company } from "#types/Company";
import type { PoolClient } from "pg";
import type { CompanyMemberInput, CompanyWithRole, CreateCompanyInput, DeleteCompanyInput, ManageCompanyMemberInput, UpdateCompanyInput } from "./companies.types.js";
import type { CompanyMember } from "#types/CompanyMember";
import type { QueryOptions } from "#types/QueryOptions";

import { ConflictError, ForbiddenError, NotFoundError } from "#errors/http-errors";

import { findPublicUserById } from "#auth/services";
import { countCompanies, insertCompany, findCompanyById, findCompanyForUser, deleteCompanyById, updateCompanyById, countMembers, insertCompanyMember, findCompanyMember, removeCompanyMember, findAllMembers } from "./companies.repositories.js";
import { withTransaction } from "#database/transactions";
import { DatabaseError } from "#errors/database-errors";

export async function createCompany({ ownerId, name }: CreateCompanyInput): Promise<Company> {
    return await withTransaction(async (client: PoolClient) =>  {
        const user = await findPublicUserById(ownerId, { client, forUpdate: true });

        if (!user) {
            throw new NotFoundError("User not found.");
        }

        const companiesCount = await countCompanies(ownerId, { client });

        if (companiesCount >= user.maxCompanies)  {
            throw new ConflictError("Company limit reached.");
        }

        const company = await insertCompany({ ownerId, name }, { client });

        return company;
    })
}

export async function deleteCompany({ id, ownerId, name }: DeleteCompanyInput): Promise<void> {
    await withTransaction(async (client: PoolClient) => {
        const company = await findOwnedCompany(id, ownerId, { client, forUpdate: true });

        if (company.name !== name)   {
            throw new ConflictError("Company name does not match.");
        }

        await deleteCompanyById(id, { client });
    });
}

export async function updateCompany({ ownerId, id, name }: UpdateCompanyInput): Promise<Company> {
    return await withTransaction<Company>(async (client: PoolClient) => {
        await findOwnedCompany(id, ownerId, { client, forUpdate: true });

        const updatedCompany = await updateCompanyById({ id, name }, { client });

        return updatedCompany;
    });
}

export async function inviteMember({ ownerId, companyId, userId }: ManageCompanyMemberInput): Promise<CompanyMember> {
    if (userId === ownerId) {
        throw new ConflictError("The company owner cannot be added as a member.");
    }

    return await withTransaction(async (client: PoolClient) => {
        const company = await findOwnedCompany(companyId, ownerId, { client, forUpdate: true });

        const member = await findPublicUserById(userId, { client });

        if (!member) {
            throw new NotFoundError("User not found.");
        }

        const findMember = await findCompanyMember({ companyId, userId }, { client, forUpdate: true });

        if (findMember) {
            if (findMember.status === "ACCEPTED") throw new ConflictError("User is already a member of this company.");
            //typeguard
            if (!findMember.expiresAt) throw new DatabaseError("Invalid invitation state: expiration timestamp is null but invitation is not accepted.");

            if (!findMember.expired) throw new ConflictError("An invitation is already pending for this user.");

            await removeCompanyMember({ companyId, userId }, { client });
        }

        const membersCount = await countMembers(companyId, { client });
        if (membersCount >= company.maxMembers) {
            throw new ConflictError("Members limit reached.");
        }

        const companyMember = await insertCompanyMember({ companyId, userId }, { client });

        return companyMember;
    });
}

export async function findOwnedCompany(companyId: number, ownerId: number, queryOptions: QueryOptions): Promise<Company> {
    const company = await findCompanyById(companyId, queryOptions);

    if (!company || company.ownerId !== ownerId) {
        throw new NotFoundError("Company not found.");
    }

    return company;
}

export async function fetchCompany({ userId, companyId }: CompanyMemberInput, queryOptions: QueryOptions = {}): Promise<CompanyWithRole> {
    const company = await findCompanyForUser({ userId, companyId }, queryOptions);

    if (!company) {
        throw new NotFoundError("Company not found.");
    }

    return company;
}

export async function fetchCompanyMembers({ userId, companyId }: CompanyMemberInput): Promise<CompanyMember[]> {
    await fetchCompany({ userId, companyId });

    return await findAllMembers({ userId, companyId });
}

export async function leaveCompany({ companyId, userId }: CompanyMemberInput): Promise<void> {
    await withTransaction(async (client: PoolClient) =>  {
        const { role } = await fetchCompany({ userId, companyId }, { client });

        if (role === "OWNER") {
            throw new ConflictError("Company owner cannot leave their own company.");
        }
        
        await removeCompanyMember({ companyId, userId }, { client });
    });
}

export async function kickMember({ ownerId, companyId, userId }: ManageCompanyMemberInput): Promise<void> {
    await withTransaction(async (client: PoolClient) =>  {
        const owner = await fetchCompany({ userId: ownerId, companyId }, { client });

        if (owner.role !== "OWNER") {
            throw new ForbiddenError("Only the company owner can remove members.");
        }

        if (ownerId === userId) {
            throw new ConflictError("Company owner cannot be removed.");
        }

        const user = await findCompanyMember({ companyId, userId }, { client, forUpdate: true });

        if (!user) {
            throw new NotFoundError("User not found.");
        }

        await removeCompanyMember({ userId, companyId }, { client });
    });
}