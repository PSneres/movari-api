import AppError from "#errors/app-error";

export class HttpError extends AppError {
    constructor(message: string, public status: number) {
        super(message, status >= 500 ? "error" : "warn");
    }
}

export class BadRequestError extends HttpError {
    constructor(message: string) {
        super(message, 400);
    }
}

export class UnauthorizedError extends HttpError {
    constructor(message: string) {
        super(message, 401);
    }
}

export class ForbiddenError extends HttpError {
    constructor(message: string) {
        super(message, 403);
    }
}

export class NotFoundError extends HttpError {
    constructor(message: string) {
        super(message, 404);
    }
}

export class ConflictError extends HttpError {
    constructor(message: string) {
        super(message, 409);
    }
}

export class TooManyRequestsError extends HttpError {
    constructor(message: string) {
        super(message, 429);
    }
}

export class IdempotencyKeyReused extends ConflictError {
    constructor(message: string) {
        super(message);
    }
}