import AppError from "../../src/errors/app-error";
import {
  BadRequestError,
  ConflictError,
  ForbiddenError,
  HttpError,
  IdempotencyKeyReused,
  NotFoundError,
  TooManyRequestsError,
  UnauthorizedError,
} from "../../src/errors/http-errors";
import { ConfigurationError, EnvironmentVariableError } from "../../src/errors/configuration-errors";
import {
  DatabaseConnectionError,
  DatabaseError,
  DatabaseQueryError,
} from "../../src/errors/database-errors";

const httpErrors: Array<{
  name: string;
  create: (message: string) => HttpError;
  status: number;
  code: string;
}> = [
  { name: "BadRequestError", create: (m) => new BadRequestError(m), status: 400, code: "BAD_REQUEST_ERROR" },
  { name: "UnauthorizedError", create: (m) => new UnauthorizedError(m), status: 401, code: "UNAUTHORIZED_ERROR" },
  { name: "ForbiddenError", create: (m) => new ForbiddenError(m), status: 403, code: "FORBIDDEN_ERROR" },
  { name: "NotFoundError", create: (m) => new NotFoundError(m), status: 404, code: "NOT_FOUND_ERROR" },
  { name: "ConflictError", create: (m) => new ConflictError(m), status: 409, code: "CONFLICT_ERROR" },
  { name: "TooManyRequestsError", create: (m) => new TooManyRequestsError(m), status: 429, code: "TOO_MANY_REQUESTS_ERROR" },
  { name: "IdempotencyKeyReused", create: (m) => new IdempotencyKeyReused(m), status: 409, code: "IDEMPOTENCY_KEY_REUSED" },
];

const configurationErrors: Array<{
  name: string;
  create: (message: string) => ConfigurationError;
  parent: new (message: string) => Error;
  code: string;
}> = [
  { name: "ConfigurationError", create: (m) => new ConfigurationError(m), parent: Error, code: "CONFIGURATION_ERROR" },
  { name: "EnvironmentVariableError", create: (m) => new EnvironmentVariableError(m), parent: ConfigurationError, code: "ENVIRONMENT_VARIABLE_ERROR" },
];

const databaseErrors: Array<{
  name: string;
  create: (message: string) => DatabaseError;
  parent: new (message: string) => AppError;
  code: string;
}> = [
  { name: "DatabaseError", create: (m) => new DatabaseError(m), parent: AppError, code: "DATABASE_ERROR" },
  { name: "DatabaseConnectionError", create: (m) => new DatabaseConnectionError(m), parent: DatabaseError, code: "DATABASE_CONNECTION_ERROR" },
  { name: "DatabaseQueryError", create: (m) => new DatabaseQueryError(m), parent: DatabaseError, code: "DATABASE_QUERY_ERROR" },
];

describe("HTTP errors", () => {
  it.each(httpErrors)("$name exposes status $status and code $code", ({ create, status, code }) => {
    const error = create("Something went wrong");

    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(HttpError);
    expect(error.status).toBe(status);
    expect(error.code).toBe(code);
    expect(error.message).toBe("Something went wrong");
  });
});

describe("configuration errors", () => {
  it.each(configurationErrors)("$name is independent from AppError and exposes code $code", ({ create, parent, code }) => {
    const error = create("Invalid configuration");

    expect(error).toBeInstanceOf(Error);
    expect(error).toBeInstanceOf(parent);
    expect(error).not.toBeInstanceOf(AppError);
    expect(error.code).toBe(code);
    expect("status" in error).toBe(false);
    expect(error.message).toBe("Invalid configuration");
  });
});

describe("database errors", () => {
  it.each(databaseErrors)("$name extends its parent and exposes code $code", ({ create, parent, code }) => {
    const error = create("Database failure");

    expect(error).toBeInstanceOf(AppError);
    expect(error).toBeInstanceOf(parent);
    expect(error.code).toBe(code);
    expect("status" in error).toBe(false);
    expect(error.message).toBe("Database failure");
  });
});

describe("code derivation", () => {
  it("uses the concrete class name", () => {
    class CustomError extends AppError {}

    expect(new CustomError("custom").code).toBe("CUSTOM_ERROR");
  });
});
