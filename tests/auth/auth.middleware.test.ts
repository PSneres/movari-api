import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import jwt from "jsonwebtoken";
import request from "supertest";

import { getPool } from "../../src/database/pool";
import { getJWTSecret } from "../../src/configs/env";
import errorHandler from "../../src/middlewares/error-handler.middleware";
import { RENEW_AFTER_SECONDS, TOKEN_COOKIE_NAME, TOKEN_TTL_SECONDS } from "../../src/modules/auth/auth.constants";
import { requireAuth } from "../../src/modules/auth/auth.middleware";
import { findUserByEmail } from "../../src/modules/auth/auth.repositories";
import { registerUser } from "../../src/modules/auth/auth.services";

const JWT_SECRET = getJWTSecret();
const createdEmails = new Set<string>();
let userSequence = 0;

function buildApp(): express.Express {
  const app = express();
  app.use(cookieParser());
  app.get("/protected", requireAuth, (_req, res) => {
    res.status(200).json({ user: res.locals.user });
  });
  app.use(errorHandler);
  return app;
}

function uniqueEmail(): string {
  const email = `auth-middleware-${randomUUID()}@movari.test`;
  createdEmails.add(email);
  return email;
}

function newUserInput() {
  userSequence += 1;
  return {
    name: `Middleware User ${userSequence}`,
    email: uniqueEmail(),
    password: "correct-horse-battery",
  };
}

function cookieHeader(token: string): string {
  return `${TOKEN_COOKIE_NAME}=${token}`;
}

function getSetCookieHeaders(headers: Record<string, unknown>): string[] {
  const header = headers["set-cookie"];
  if (header === undefined) return [];
  return Array.isArray(header) ? header.map(String) : [String(header)];
}

function tokenFromSetCookie(setCookie: string): string {
  const [pair] = setCookie.split(";");
  if (!pair) throw new Error("Missing cookie pair.");
  const prefix = `${TOKEN_COOKIE_NAME}=`;
  if (!pair.startsWith(prefix)) throw new Error("Unexpected cookie name.");
  return pair.slice(prefix.length);
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function signOldToken(sub: string, pwdAt: number, issuedAt: number): string {
  return jwt.sign({ sub, pwdAt, iat: issuedAt }, JWT_SECRET, {
    algorithm: "HS256",
    expiresIn: TOKEN_TTL_SECONDS,
  });
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdEmails.size === 0) return;

  const pool = await getPool();
  await pool.query("DELETE FROM users WHERE email = ANY($1)", [[...createdEmails]]);
  createdEmails.clear();
}

async function createUserWithSession() {
  const input = newUserInput();
  const registered = await registerUser(input);
  const row = await findUserByEmail(input.email);
  if (!row) throw new Error("Registered user was not found.");
  return { input, registered, row };
}

describe("requireAuth middleware", () => {
  const app = buildApp();

  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  it("rejects a request without the session cookie", async () => {
    const response = await request(app).get("/protected");

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      code: "UNAUTHORIZED_ERROR",
      message: "Invalid or expired session",
    });
  });

  it("rejects empty and malformed cookie values", async () => {
    const empty = await request(app).get("/protected").set("Cookie", `${TOKEN_COOKIE_NAME}=`);
    const malformed = await request(app).get("/protected").set("Cookie", cookieHeader("not-a-jwt"));

    for (const response of [empty, malformed]) {
      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });
    }
  });

  it("authenticates a fresh token, exposes the user in res.locals and does not renew the cookie", async () => {
    const { registered } = await createUserWithSession();

    const response = await request(app)
      .get("/protected")
      .set("Cookie", cookieHeader(registered.token));

    expect(response.status).toBe(200);
    expect(response.body.user).toMatchObject({
      id: registered.user.id,
      name: registered.user.name,
      email: registered.user.email,
      maxCompanies: registered.user.maxCompanies,
      emailVerifiedAt: null,
    });
    expect(response.body.user).not.toHaveProperty("passwordHash");
    expect(response.body.user).not.toHaveProperty("passwordChangedAt");
    expect(getSetCookieHeaders(response.headers)).toHaveLength(0);
  });

  it("renews the cookie once the token is 24 hours old and the new cookie authenticates", async () => {
    const { registered, row } = await createUserWithSession();
    const issuedAt = nowInSeconds() - RENEW_AFTER_SECONDS;
    const oldToken = signOldToken(String(row.id), row.passwordChangedAt.getTime(), issuedAt);

    const first = await request(app).get("/protected").set("Cookie", cookieHeader(oldToken));

    expect(first.status).toBe(200);
    expect(first.body.user).toMatchObject({ id: registered.user.id, email: registered.user.email });

    const setCookies = getSetCookieHeaders(first.headers);
    expect(setCookies).toHaveLength(1);
    const setCookie = setCookies[0];
    if (!setCookie) throw new Error("Expected a Set-Cookie header.");

    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("Secure");
    expect(setCookie).toContain("SameSite=Lax");
    expect(setCookie).toContain("Path=/api");
    expect(setCookie).toContain(`Max-Age=${TOKEN_TTL_SECONDS}`);

    const refreshedToken = tokenFromSetCookie(setCookie);
    expect(refreshedToken).not.toBe(oldToken);

    const second = await request(app)
      .get("/protected")
      .set("Cookie", cookieHeader(refreshedToken));

    expect(second.status).toBe(200);
    expect(second.body.user).toMatchObject({ id: registered.user.id, email: registered.user.email });
    expect(getSetCookieHeaders(second.headers)).toHaveLength(0);
  });

  it("rejects a valid token after the user's password timestamp changes", async () => {
    const { registered } = await createUserWithSession();
    const pool = await getPool();
    await pool.query(
      "UPDATE users SET password_changed_at = password_changed_at + interval '1 second' WHERE id = $1",
      [registered.user.id],
    );

    const response = await request(app)
      .get("/protected")
      .set("Cookie", cookieHeader(registered.token));

    expect(response.status).toBe(401);
    expect(response.body).toEqual({
      code: "UNAUTHORIZED_ERROR",
      message: "Invalid or expired session",
    });
  });
});
