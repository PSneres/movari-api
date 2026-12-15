import { BadRequestError } from "#errors/http-errors";
import type { Request, Response, NextFunction, RequestHandler } from "express";
import type { ZodType } from "zod";

export function validateBody(schema: ZodType): RequestHandler {
    return (req: Request, res:  Response, next: NextFunction) => {
        const result = schema.safeParse(req.body);
        
        if (!result.success) {
            return next(new BadRequestError(result.error.issues[0]?.message ?? "Invalid request body"));
        }
    
        res.locals.body = result.data;
        next();
    }
}