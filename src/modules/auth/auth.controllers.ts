import type { LoginInput, RegisterInput } from "./auth.schemas.js";
import type { Request, Response } from "express";
import type { User } from "#types/User";

import { loginUser, registerUser } from "./auth.services.js";
import { TOKEN_COOKIE_NAME, TOKEN_COOKIE_OPTIONS } from "./auth.constants.js";

export async function register(_req: Request, res: Response) {
    const input: RegisterInput = res.locals.body;
    
    const { user, token } = await registerUser(input);

    res.cookie(
        TOKEN_COOKIE_NAME,
        token,
        TOKEN_COOKIE_OPTIONS
    );

    res.status(201).json({ user });
}

export async function login(_req: Request, res: Response) {
    const input: LoginInput  = res.locals.body;

    const { user, token } = await loginUser(input);

    res.cookie(
        TOKEN_COOKIE_NAME,
        token,
        TOKEN_COOKIE_OPTIONS
    );

    res.status(200).json({ user });
}

export async function logout(_req: Request, res: Response) {
    res.clearCookie(TOKEN_COOKIE_NAME, TOKEN_COOKIE_OPTIONS);

    res.status(204).end();
}

export async function getCurrentUser(_req: Request, res: Response) {
    const user: User = res.locals.user;

    res.status(200).json({ user });
}