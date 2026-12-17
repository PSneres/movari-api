import type { Request, Response, NextFunction } from "express";

import { UnauthorizedError } from "#errors/http-errors";

import { SESSION_ERROR_MESSAGE, TOKEN_COOKIE_NAME, TOKEN_COOKIE_OPTIONS } from "./auth.constants.js";
import { authenticateSession } from "./auth.services.js";

export async function requireAuth(req: Request, res: Response, next: NextFunction): Promise<void> {
    const cookieToken = req.cookies[TOKEN_COOKIE_NAME];

    if (typeof cookieToken !== "string" || cookieToken.length <= 0) {
        throw new UnauthorizedError(SESSION_ERROR_MESSAGE)
    }

    const { user, refreshedToken } = await authenticateSession(cookieToken);

    res.locals.user = user;
    
   if (refreshedToken) {
        res.cookie(
            TOKEN_COOKIE_NAME,
            refreshedToken,
            TOKEN_COOKIE_OPTIONS
        );
    }

    next();
}