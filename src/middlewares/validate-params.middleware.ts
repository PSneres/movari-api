import { BadRequestError } from "#errors/http-errors";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { ZodType } from "zod";

export function validateParams(schema: ZodType): RequestHandler {
    return (req: Request, res:  Response, next: NextFunction) => {
        const result = schema.safeParse(req.params);
        
        if (!result.success) {
            return next(new BadRequestError(result.error.issues[0]?.message ?? "Invalid request params"));
        }
    
        res.locals.params = result.data;
        next();
    }
}