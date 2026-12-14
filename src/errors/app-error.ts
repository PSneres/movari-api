import { toScreamingSnakeCase } from "#utils/string-utils";
import { logger } from "#utils/logger";

export default class AppError extends Error {
    readonly code: string;

    constructor(message: string, readonly logLevel: "error" | "warn" | "info" = "error") {
        super(message);
        this.code = toScreamingSnakeCase(new.target.name);
        
        logger[logLevel]({ err: this }, message);
    }
}