import { TooManyRequestsError } from "#errors/http-errors";
import { logger } from "#utils/logger";
import { rateLimit } from "express-rate-limit";
import type { Response, Request, NextFunction } from "express";

const rateLimitHandler = (req: Request, res: Response, next: NextFunction) => {
    logger.warn(
        { userId: res.locals.user?.id, method: req.method, path: req.originalUrl },
        "Authenticated rate limit exceeded"
    );

    next(new TooManyRequestsError("Too many requests."));
};
const keyGenerator = (_req: Request, res: Response) => String(res.locals.user.id);

export default rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: rateLimitHandler,
    keyGenerator
});