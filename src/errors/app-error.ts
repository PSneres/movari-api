import { toScreamingSnakeCase } from "#utils/string-utils";

export default class AppError extends Error {
    readonly code: string;

    constructor(message: string) {
        super(message);
        this.code = toScreamingSnakeCase(new.target.name);
    }
}