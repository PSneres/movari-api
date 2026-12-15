import type { User } from "#types/User";

export interface UserRow extends User {
    passwordHash: string;
    passwordChangedAt: Date;
}

export type TokenPayload = { 
    sub: string; 
    pwdAt: number 
}