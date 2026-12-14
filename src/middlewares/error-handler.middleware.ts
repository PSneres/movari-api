import type { Request, Response, NextFunction } from "express";
import { HttpError } from "#errors/http-errors";
import { logger } from "#utils/logger";

export default function errorHandler(err: Error, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).json({ code: err.code, message: err.message });
  }

  logger.error({ err, method: req.method, path: req.originalUrl }, "Unhandled error");
  
  return res.status(500).json({ code: "INTERNAL_ERROR", message: "Internal server error" });
}