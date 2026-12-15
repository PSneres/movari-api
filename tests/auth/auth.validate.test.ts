import type { NextFunction, Request, Response } from "express";

import { BadRequestError } from "../../src/errors/http-errors";
import { loginSchema, registerSchema } from "../../src/modules/auth/auth.schemas";
import { validateLogin, validateRegister } from "../../src/modules/auth/auth.validate";

type Middleware = (req: Request, res: Response, next: NextFunction) => unknown;

function runMiddleware(middleware: Middleware, body: unknown) {
  const req = { body } as Request;
  const locals: Record<string, unknown> = {};
  const res = { locals } as unknown as Response;

  let calls = 0;
  let error: unknown;

  const next: NextFunction = (err?: unknown) => {
    calls += 1;
    error = err;
  };

  middleware(req, res, next);

  return { locals, calls, error };
}

describe("validateRegister", () => {
  it("stores the parsed body in res.locals and calls next without an error", () => {
    const { locals, calls, error } = runMiddleware(validateRegister, {
      name: "  Ana Lima  ",
      email: "  Ana@Movari.com ",
      password: "correct-horse",
      role: "admin",
    });

    expect(calls).toBe(1);
    expect(error).toBeUndefined();
    expect(locals.body).toEqual({
      name: "Ana Lima",
      email: "ana@movari.com",
      password: "correct-horse",
    });
  });

  it("passes a BadRequestError for an invalid email and does not set res.locals", () => {
    const { locals, calls, error } = runMiddleware(validateRegister, {
      name: "Ana Lima",
      email: "not-an-email",
      password: "correct-horse",
    });

    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error).toMatchObject({
      status: 400,
      code: "BAD_REQUEST_ERROR",
      message: "Invalid email address",
    });
    expect(locals.body).toBeUndefined();
  });

  it("passes a BadRequestError when the body is missing", () => {
    const { locals, calls, error } = runMiddleware(validateRegister, undefined);

    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).status).toBe(400);
    expect(locals.body).toBeUndefined();
  });

  it("passes the first schema issue as the error message", () => {
    const payload = { name: "", email: "ana@movari.com", password: "short" };
    const expectedMessage = registerSchema.safeParse(payload).error?.issues[0]?.message;
    const { error } = runMiddleware(validateRegister, payload);

    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).message).toBe(expectedMessage);
  });
});

describe("validateLogin", () => {
  it("normalizes the email and accepts a password shorter than the policy", () => {
    const { locals, calls, error } = runMiddleware(validateLogin, {
      email: "  Ana@Movari.com ",
      password: "x",
    });

    expect(calls).toBe(1);
    expect(error).toBeUndefined();
    expect(locals.body).toEqual({ email: "ana@movari.com", password: "x" });
  });

  it("passes a BadRequestError for an empty password and does not set res.locals", () => {
    const payload = { email: "ana@movari.com", password: "" };
    const parsed = loginSchema.safeParse(payload);
    const { locals, calls, error } = runMiddleware(validateLogin, payload);

    expect(calls).toBe(1);
    expect(error).toBeInstanceOf(BadRequestError);
    expect(error).toMatchObject({ status: 400, code: "BAD_REQUEST_ERROR" });
    expect((error as BadRequestError).message).toBe(parsed.error?.issues[0]?.message);
    expect(locals.body).toBeUndefined();
  });

  it("passes a BadRequestError for an invalid email", () => {
    const { error } = runMiddleware(validateLogin, {
      email: "not-an-email",
      password: "x",
    });

    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).message).toBe("Invalid email address");
  });

  it("passes a BadRequestError when the body is missing", () => {
    const { error } = runMiddleware(validateLogin, undefined);

    expect(error).toBeInstanceOf(BadRequestError);
    expect((error as BadRequestError).status).toBe(400);
  });
});
