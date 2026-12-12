import type { Request, Response, NextFunction } from "express";
import { HttpError } from "#errors/http-errors";

export default function errorHandler(err: Error, _req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ code: err.code, message: err.message });
  }

  return res.status(500).json({ code: "INTERNAL_ERROR", message: "Internal server error" });
}