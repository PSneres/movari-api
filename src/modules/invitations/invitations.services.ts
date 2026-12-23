import type { CompanyMemberInfo, InvitationInput, InvitationLookup } from "./invitation.types.js";
import type { PoolClient } from "pg";
import type { QueryOptions } from "#types/QueryOptions";

import { withTransaction } from "#database/transactions";
import { findInvitationById, updateInvitationById } from "./invitations.repositories.js";
import { ConflictError, NotFoundError } from "#errors/http-errors";
import { removeCompanyMember } from "#companies/repositories";

export async function declineInvite({ userId, invitationId }: InvitationInput): Promise<void> {
    const expired = await withTransaction(async (client: PoolClient) => {
        const invitation = await findValidInvitation({ userId, invitationId }, { client, forUpdate: true });

        await removeCompanyMember({ companyId: invitation.companyId, userId }, { client });

        return invitation.expired;
    });

    if (expired) {
        throw new ConflictError("Invitation has expired.");
    }
}

export async function acceptInvite({ userId, invitationId }: InvitationInput): Promise<CompanyMemberInfo> {
    const result = await withTransaction(async (client: PoolClient) => {
        const invitation = await findValidInvitation({ userId, invitationId }, { client, forUpdate: true });

        if (invitation.expired) {
            await removeCompanyMember({ companyId: invitation.companyId, userId }, { client });
            return { expired: true as const };
        }

        const acceptedInvitation = await updateInvitationById({ invitationId }, { client });

        return { expired: false as const, invitation: acceptedInvitation };
    });

    if (result.expired) {
        throw new ConflictError("Invitation has expired.");
    }

    return result.invitation;
}

export async function findValidInvitation({ userId, invitationId }: InvitationInput, queryOptions: QueryOptions = {}): Promise<InvitationLookup> {
    const invitation = await findInvitationById(invitationId, queryOptions);

    if (!invitation || invitation.userId !== userId) {
        throw new NotFoundError("Invitation not found.");
    }

    if (invitation.status !== "PENDING") {
        throw new ConflictError("Invitation is no longer pending.");
    }

    return invitation;
}
