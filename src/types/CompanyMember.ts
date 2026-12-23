export interface CompanyMember {
    id: number,
    userId: number,
    companyId: number,
    status: "PENDING" | "ACCEPTED",
    invitedAt: Date,
    expiresAt: Date | null,
    joinedAt: Date | null
}