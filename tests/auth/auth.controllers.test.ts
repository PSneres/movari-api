import { randomUUID } from "node:crypto";
import cookieParser from "cookie-parser";
import express from "express";
import request from "supertest";

import { getPool } from "../../src/database/pool";
import errorHandler from "../../src/middlewares/error-handler.middleware";
import jsonParser from "../../src/middlewares/json-parser.middleware";
import { TOKEN_COOKIE_NAME, TOKEN_TTL_SECONDS } from "../../src/modules/auth/auth.constants";
import { getCurrentUser, login, logout, register } from "../../src/modules/auth/auth.controllers";
import { requireAuth } from "../../src/modules/auth/auth.middleware";
import { validateLogin, validateRegister } from "../../src/modules/auth/auth.validate";

const createdEmails = new Set<string>();
let userSequence = 0;

function buildApp(): express.Express {
  const app = express();
  app.use(cookieParser());
  app.use(jsonParser);
  app.post("/register", validateRegister, register);
  app.post("/login", validateLogin, login);
  app.post("/logout", logout);
  app.get("/me", requireAuth, getCurrentUser);
  app.use(errorHandler);
  return app;
}

function uniqueEmail(): string {
  const email = `auth-controller-${randomUUID()}@movari.test`;
  createdEmails.add(email);
  return email;
}

function newRegistration() {
  userSequence += 1;
  return {
    name: `Controller User ${userSequence}`,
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

async function deleteCreatedUsers(): Promise<void> {
  if (createdEmails.size === 0) return;

  const pool = await getPool();
  await pool.query("DELETE FROM users WHERE email = ANY($1)", [[...createdEmails]]);
  createdEmails.clear();
}

describe("auth controllers", () => {
  const app = buildApp();

  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("register", () => {
    it("returns 201 with the public user wrapped in { user } and sets the session cookie", async () => {
      const input = newRegistration();

      const response = await request(app).post("/register").send(input);

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        user: expect.objectContaining({
          id: expect.any(Number),
          name: input.name,
          email: input.email,
          maxCompanies: 3,
          emailVerifiedAt: null,
          createdAt: expect.any(String),
        }),
      });
      expect(response.body.user).not.toHaveProperty("passwordHash");
      expect(response.body.user).not.toHaveProperty("passwordChangedAt");
      expect(response.body).not.toHaveProperty("token");

      const setCookies = getSetCookieHeaders(response.headers);
      expect(setCookies).toHaveLength(1);
      const setCookie = setCookies[0];
      if (!setCookie) throw new Error("Expected a Set-Cookie header.");

      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toContain("Path=/api");
      expect(setCookie).toContain(`Max-Age=${TOKEN_TTL_SECONDS}`);

      const me = await request(app)
        .get("/me")
        .set("Cookie", cookieHeader(tokenFromSetCookie(setCookie)));

      expect(me.status).toBe(200);
      expect(me.body.user).toMatchObject({ id: response.body.user.id, email: input.email });
    });

    it("returns 400 for an invalid body and 409 for a duplicated email", async () => {
      const invalid = await request(app).post("/register").send({
        name: "Ana",
        email: "not-an-email",
        password: "short",
      });

      expect(invalid.status).toBe(400);
      expect(invalid.body.code).toBe("BAD_REQUEST_ERROR");

      const input = newRegistration();
      await request(app).post("/register").send(input);
      const duplicated = await request(app).post("/register").send({ ...input, name: "Another Name" });

      expect(duplicated.status).toBe(409);
      expect(duplicated.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Email already in use",
      });
    });
  });

  describe("login", () => {
    it("returns 200 with { user } and sets the session cookie for valid credentials", async () => {
      const input = newRegistration();
      const registered = await request(app).post("/register").send(input);

      const response = await request(app)
        .post("/login")
        .send({ email: input.email, password: input.password });

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ user: registered.body.user });
      expect(response.body).not.toHaveProperty("token");
      expect(getSetCookieHeaders(response.headers)).toHaveLength(1);
    });

    it("returns 401 without a Set-Cookie header for wrong credentials", async () => {
      const input = newRegistration();
      await request(app).post("/register").send(input);

      const response = await request(app)
        .post("/login")
        .send({ email: input.email, password: "wrong-password" });

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid email or password",
      });
      expect(getSetCookieHeaders(response.headers)).toHaveLength(0);
    });
  });

  describe("logout", () => {
    it("clears the session cookie and returns 204 without requiring authentication", async () => {
      const input = newRegistration();
      await request(app).post("/register").send(input);

      const response = await request(app).post("/logout").set("Cookie", cookieHeader("invalid-token"));

      expect(response.status).toBe(204);
      expect(response.text).toBe("");

      const setCookies = getSetCookieHeaders(response.headers);
      expect(setCookies).toHaveLength(1);
      const setCookie = setCookies[0];
      if (!setCookie) throw new Error("Expected a Set-Cookie header.");

      expect(setCookie).toContain(`${TOKEN_COOKIE_NAME}=;`);
      expect(setCookie).toContain("Path=/api");
      expect(setCookie).toContain("HttpOnly");
      expect(setCookie).toContain("Secure");
      expect(setCookie).toContain("SameSite=Lax");
      expect(setCookie).toMatch(/Expires=Thu, 01 Jan 1970/);
    });
  });

  describe("getCurrentUser", () => {
    it("returns 200 with { user } from the authenticated session", async () => {
      const input = newRegistration();
      const registered = await request(app).post("/register").send(input);
      const setCookie = getSetCookieHeaders(registered.headers)[0];
      if (!setCookie) throw new Error("Expected a Set-Cookie header.");
      const token = tokenFromSetCookie(setCookie);

      const response = await request(app).get("/me").set("Cookie", cookieHeader(token));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ user: registered.body.user });
    });

    it("returns 401 without a session cookie", async () => {
      const response = await request(app).get("/me");

      expect(response.status).toBe(401);
      expect(response.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });
    });
  });
});
