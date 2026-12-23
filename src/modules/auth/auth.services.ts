import argon2 from "argon2";
import jwt from "jsonwebtoken";

import { getJWTSecret } from "#env";
import { ConflictError, UnauthorizedError } from "#errors/http-errors";
import type { User } from "#types/User";
import { logger } from "#utils/logger";

import { RENEW_AFTER_SECONDS, TOKEN_TTL_SECONDS, SESSION_ERROR_MESSAGE } from "./auth.constants.js";
import { findUserByEmail, findUserById, insertUser } from "./auth.repositories.js";
import { tokenPayloadSchema, type RegisterInput, type LoginInput, type TokenPayload } from "./auth.schemas.js";
import type { AuthResult, AuthenticateSessionResult, CreateUserRowInput, UserRow } from "./auth.types.js";
import type { QueryOptions } from "#types/QueryOptions";

const DUMMY_PASSWORD_HASH = "$argon2id$v=19$m=19456,t=2,p=1$PTRwDWpqTl/kejrbPpq6Kw$EyUdlUdcIHT3vk2A+yIODpGqA9myEYeMb2TrMlw7tM4";
const JWT_SECRET = getJWTSecret();

function toPublicUser({ id, name, email, maxCompanies, emailVerifiedAt, createdAt }: UserRow): User {
    return { id, name, email, maxCompanies, emailVerifiedAt, createdAt };
}

function issueToken(userRow: UserRow): string {
    const token = jwt.sign(
        {
            sub: String(userRow.id),
            pwdAt: userRow.passwordChangedAt.getTime()
        },
        JWT_SECRET,
        {
            expiresIn: TOKEN_TTL_SECONDS,
            algorithm: "HS256"
        }
    );

    return token;
}

function verifyToken(token: string): TokenPayload {
    let payload: string | jwt.JwtPayload;

    try {
        payload = jwt.verify(token, JWT_SECRET, { algorithms: ["HS256"] });
    } catch {
        throw new UnauthorizedError(SESSION_ERROR_MESSAGE);
    }

    const result = tokenPayloadSchema.safeParse(payload);

    if (!result.success) {
        throw new UnauthorizedError(SESSION_ERROR_MESSAGE);
    }

    return result.data;
}

function isUniqueViolation(err: unknown): boolean {
    const isObject = typeof err === "object" && err !== null;
    if (!isObject) return false;

    const hasCode = "code" in err;
    if (!hasCode) return false;

    const hasConstraint = "constraint" in err;
    if (!hasConstraint) return false;

    return err.code === "23505" && err.constraint === "uq_users_email";
}

async function createUserRow({ name, email, passwordHash }: CreateUserRowInput): Promise<UserRow> {
    try {
        const userRow = await insertUser(name, email, passwordHash);

        return userRow;
    } catch (err) {
        if (isUniqueViolation(err)) {
            throw new ConflictError("Email already in use");
        }
        throw err;
    }
}

export async function registerUser({ name, email, password }: RegisterInput): Promise<AuthResult> {
    const passwordHash = await argon2.hash(password, {
        type: argon2.argon2id,
        memoryCost: 19 * 1024, //19Mib
        timeCost: 2,
        parallelism: 1
    });

    const userRow = await createUserRow({ name, email, passwordHash });

    logger.info({ userId: userRow.id }, "User registered");

    return { 
        user: toPublicUser(userRow), 
        token: issueToken(userRow)
    };
}

export async function loginUser({ email, password }: LoginInput): Promise<AuthResult> {
    const user = await findUserByEmail(email);

    const passwordMatches = await argon2.verify(
        user ? user.passwordHash : DUMMY_PASSWORD_HASH,
        password
    );

    if (!user || !passwordMatches) {
        throw new UnauthorizedError("Invalid email or password");
    }

    logger.info({ userId: user.id }, "User logged in");

    return {
        user: toPublicUser(user),
        token: issueToken(user)
    }
}

function shouldRenewToken(issuedAtSeconds: number): boolean {
    const nowSeconds = Math.floor(Date.now() / 1000);

    return nowSeconds - issuedAtSeconds >= RENEW_AFTER_SECONDS;
}

export async function authenticateSession(token: string): Promise<AuthenticateSessionResult> {
    const payload = verifyToken(token);
    const userId = Number(payload.sub);
    const userRow = await findUserById(userId);

    if (!userRow || userRow.passwordChangedAt.getTime() !== payload.pwdAt) {
        throw new UnauthorizedError(SESSION_ERROR_MESSAGE);
    }

    const refreshedToken = shouldRenewToken(payload.iat) ? issueToken(userRow) : null;

    if (refreshedToken) {
        logger.debug({ userId: userRow.id }, "Session token renewed");
    }

    return {
        user: toPublicUser(userRow),
        refreshedToken
    };
}

export async function findPublicUserById(id: number, options: QueryOptions = {}): Promise<User | null> {
    const userRow = await findUserById(id, options);
    
    if (!userRow) return null;

    return toPublicUser(userRow);
}