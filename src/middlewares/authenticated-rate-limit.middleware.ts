import { TooManyRequestsError } from "#errors/http-errors";
import { rateLimit } from "express-rate-limit";
import type { Response, Request, NextFunction } from "express";

const rateLimitHandler = (_req: Request, _res: Response, next: NextFunction) => { next(new TooManyRequestsError("Too many requests.")) };
const keyGenerator = (_req: Request, res: Response) => String(res.locals.user.id);

export default rateLimit({
    windowMs: 60 * 1000,
    limit: 120,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    handler: rateLimitHandler,
    keyGenerator
});