import AppError from "#errors/app-error";

export class ConfigurationError extends AppError {
    constructor(message: string) {
        super(message);
    }
}

export class EnvironmentVariableError extends ConfigurationError {
    constructor(message: string) {
        super(message);
    }
}