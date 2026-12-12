import AppError from "#errors/app-error";

export class DatabaseError extends AppError {
    constructor(message: string) {
        super(message);
    }
}

export class DatabaseConnectionError extends DatabaseError {
    constructor(message: string) {
        super(message);
    }
}

export class DatabaseQueryError extends DatabaseError {
    constructor(message: string) {
        super(message);
    }
}