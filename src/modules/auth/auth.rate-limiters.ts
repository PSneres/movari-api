import { TooManyRequestsError } from "#errors/http-errors";
import { logger } from "#utils/logger";
import { rateLimit, ipKeyGenerator } from "express-rate-limit";
import type { Response, Request, NextFunction } from "express";

const rateLimitHandler = (req: Request, _res: Response, next: NextFunction) => {
    logger.warn(
        { ip: req.ip, method: req.method, path: req.originalUrl },
        "Rate limit exceeded"
    );

    next(new TooManyRequestsError("Too many requests."));
};

export const registerLimiter = rateLimit({
    windowMs: 60 * 60 * 1000,
    limit: 5,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: rateLimitHandler,
    keyGenerator: (req: Request) => ipKeyGenerator(req.ip ?? "127.0.0.1")
});

export const loginLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: 10,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: rateLimitHandler,
    keyGenerator: (req: Request, res: Response) => {
        const ip = ipKeyGenerator(req.ip ?? "127.0.0.1");
        const email = res.locals.body.email.trim().toLowerCase();

        return `${ip}:${email}`;
    }
});