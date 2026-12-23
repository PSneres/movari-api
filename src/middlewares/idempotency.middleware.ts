import { BadRequestError, IdempotencyKeyReused } from "#errors/http-errors";
import type { User } from "#types/User";
import type { Request, Response, NextFunction } from "express";
import * as z from "zod";

const IDEMPOTENCY_TTL_MS = 60 * 1000;
const CLEANUP_INTERVAL_MS = 60 * 1000;

const uuidSchema = z.uuid();

type EntryStatus = "in-progress" | "completed";
interface IdempotencyEntry {
    status: EntryStatus,
    expiresAt: number
}

const cache = new Map<string, IdempotencyEntry>();

setInterval(() => {
    for (const [key, entry] of cache) {
        if (entry.expiresAt <= Date.now()) {
            cache.delete(key);
        }
    }
}, CLEANUP_INTERVAL_MS).unref();

function addCache(key: string, status: EntryStatus) {
    cache.set(key, {
        status: status,
        expiresAt: Date.now() + IDEMPOTENCY_TTL_MS
    });
}

function addEventFinish(res: Response, cacheKey: string) {
    res.once("finish", () => {
        const statusCode = res.statusCode;

        if (statusCode < 400) {
            addCache(cacheKey, "completed")  
        } else {
            cache.delete(cacheKey);
        }
    });
}

export function requireIdempotencyKey(req: Request, res: Response, next: NextFunction) {
    const idempotencyKey = req.get("Idempotency-Key");

    const validateResult = uuidSchema.safeParse(idempotencyKey);

    if (!validateResult.success) {
        return next(new BadRequestError("Idempotency-Key header is required and must be a valid UUID."));
    }

    const user: User = res.locals.user;
    const cacheKey = `${user.id}:${idempotencyKey}`;

    const cachedValue = cache.get(cacheKey);

    if (!cachedValue) {
        addCache(cacheKey, "in-progress");
        addEventFinish(res, cacheKey);

        return next();
    }
   
    const isExpired = cachedValue.expiresAt <= Date.now();

    const conflictMessage = cachedValue.status === "in-progress" ? "is still being processed." :  "was already used.";

    if (isExpired) {
        addCache(cacheKey, "in-progress");
    } else {
        return next(new IdempotencyKeyReused(`A request with this Idempotency-Key ${conflictMessage}`));
    }

    addEventFinish(res, cacheKey);

    return next();
}