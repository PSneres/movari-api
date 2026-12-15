export interface User {
    id: number;
    name: string;
    email: string;
    emailVerifiedAt: Date | null;
    maxCompanies: number;
    createdAt: Date;
}
