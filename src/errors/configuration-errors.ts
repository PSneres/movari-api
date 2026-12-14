import { toScreamingSnakeCase } from "#utils/string-utils";

export class ConfigurationError extends Error {
    readonly code: string;
    constructor(message: string) {
        super(message);
        
        this.code = toScreamingSnakeCase(new.target.name);
    }
}

export class EnvironmentVariableError extends ConfigurationError {
    constructor(message: string) {
        super(message);
    }
}