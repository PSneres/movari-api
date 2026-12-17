import type { User } from "#types/User";
import type { RegisterInput } from "./auth.schemas.js";

export interface UserRow extends User {
    passwordHash: string;
    passwordChangedAt: Date;
}
export interface AuthResult {
    user: User;
    token: string;
}

export type CreateUserRowInput = Omit<RegisterInput, "password"> & { passwordHash: string };

export interface AuthenticateSessionResult {
    user: User,
    refreshedToken: string | null
}