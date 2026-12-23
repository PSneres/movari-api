import type { CompanyMember } from "#types/CompanyMember";

export interface CompanyMemberInfo extends CompanyMember {
    companyName: string;
}

export interface InvitationInput {
    userId: number;
    invitationId: number;
}

export interface InvitationLookup extends CompanyMemberInfo {
    expired: boolean;
}

export interface UpdateInvitationInput {
    invitationId: number;
}