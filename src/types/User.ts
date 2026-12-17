export interface User {
    id: number,
    name: string,
    email: string,
    maxCompanies: number,
    emailVerifiedAt: Date | null,
    createdAt: Date
}