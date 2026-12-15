import express from "express";
import type { Request, Response, NextFunction } from "express";
import { BadRequestError } from "#errors/http-errors";

const jsonParser = express.json();

export default function jsonParserMiddleware( req: Request, res:Response, next: NextFunction ): void {
    jsonParser(req, res, (err?: unknown) => {
        if (!err) return next();
        if (err instanceof SyntaxError) return next(new BadRequestError("Invalid JSON body"));

        next(err);
    });
}