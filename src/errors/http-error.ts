import AppError from "#errors/app-error";

export default class HttpError extends AppError {
    constructor(message: string, public status: number) {
        super(message);
    }
}