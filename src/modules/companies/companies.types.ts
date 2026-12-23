import type { Company } from "#types/Company";
import type { CompanyMember } from "#types/CompanyMember";
import type { CompanyInput } from "./companies.schemas.js";

export interface CreateCompanyInput extends CompanyInput {
    ownerId: number;
}

export interface DeleteCompanyInput extends CompanyInput {
    ownerId: number;
    id: number;
}

export interface UpdateCompanyInput extends CompanyInput {
    ownerId: number;
    id: number;
}

export interface CompanyMemberInput { 
    companyId: number, 
    userId: number
}

export interface ManageCompanyMemberInput extends CompanyMemberInput {
    ownerId: number
}

export interface CompanyMemberWithExpiry extends CompanyMember {
    expired: boolean
}

export interface CompanyWithRole extends Company {
    role: "OWNER" | "MEMBER";
}