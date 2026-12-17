import { randomUUID } from "node:crypto";
import jwt from "jsonwebtoken";

import { getPool } from "../../src/database/pool";
import { getJWTSecret } from "../../src/configs/env";
import { RENEW_AFTER_SECONDS, TOKEN_TTL_SECONDS } from "../../src/modules/auth/auth.constants";
import { findUserByEmail } from "../../src/modules/auth/auth.repositories";
import { authenticateSession, loginUser, registerUser } from "../../src/modules/auth/auth.services";
import { ConflictError, UnauthorizedError } from "../../src/errors/http-errors";

const JWT_SECRET = getJWTSecret();
const createdEmails = new Set<string>();
let userSequence = 0;

function uniqueEmail(): string {
  const email = `auth-service-${randomUUID()}@movari.test`;
  createdEmails.add(email);
  return email;
}

function newUserInput() {
  userSequence += 1;
  return {
    name: `Test User ${userSequence}`,
    email: uniqueEmail(),
    password: "correct-horse-battery",
  };
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdEmails.size === 0) return;

  const pool = await getPool();
  await pool.query("DELETE FROM users WHERE email = ANY($1)", [[...createdEmails]]);
  createdEmails.clear();
}

function nowInSeconds(): number {
  return Math.floor(Date.now() / 1000);
}

function signToken(payload: Record<string, unknown>, expiresIn: number = TOKEN_TTL_SECONDS): string {
  return jwt.sign(payload, JWT_SECRET, { algorithm: "HS256", expiresIn });
}

function decodePayload(token: string): jwt.JwtPayload {
  const payload = jwt.decode(token);
  if (!payload || typeof payload === "string") {
    throw new Error("Expected an object JWT payload.");
  }
  return payload;
}

async function createRegisteredUser() {
  const input = newUserInput();
  const registered = await registerUser(input);
  const row = await findUserByEmail(input.email);
  if (!row) throw new Error("Registered user was not found.");
  return { input, registered, row };
}

describe("auth services", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("registerUser", () => {
    it("creates the user and returns the public user with a working session token", async () => {
      const input = newUserInput();
      const result = await registerUser(input);

      expect(result.user).toMatchObject({
        name: input.name,
        email: input.email,
        maxCompanies: 3,
        emailVerifiedAt: null,
      });
      expect(result.user.id).toEqual(expect.any(Number));
      expect(result.user.createdAt).toBeInstanceOf(Date);
      expect(result.user).not.toHaveProperty("passwordHash");
      expect(result.user).not.toHaveProperty("passwordChangedAt");

      const session = await authenticateSession(result.token);
      expect(session.user).toEqual(result.user);
      expect(session.refreshedToken).toBeNull();
    });

    it("stores an Argon2id hash and unique salts for equal passwords", async () => {
      const password = "same-password-123";
      const first = newUserInput();
      const second = newUserInput();

      await registerUser({ ...first, password });
      await registerUser({ ...second, password });

      const firstRow = await findUserByEmail(first.email);
      const secondRow = await findUserByEmail(second.email);

      expect(firstRow?.passwordHash).toMatch(/^\$argon2id\$/);
      expect(firstRow?.passwordHash).not.toBe(password);
      expect(firstRow?.passwordHash).not.toBe(secondRow?.passwordHash);
    });

    it("throws ConflictError when the email is already in use", async () => {
      const input = newUserInput();
      await registerUser(input);

      const error = await registerUser({ ...input, name: "Another Name" }).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(ConflictError);
      expect(error).toMatchObject({ code: "CONFLICT_ERROR", message: "Email already in use" });
    });
  });

  describe("loginUser", () => {
    it("returns the public user and a working token for valid credentials", async () => {
      const { input, registered } = await createRegisteredUser();

      const result = await loginUser({ email: input.email, password: input.password });

      expect(result.user).toEqual(registered.user);
      const session = await authenticateSession(result.token);
      expect(session.user).toEqual(registered.user);
    });

    it("throws the same UnauthorizedError for a wrong password and an unknown email", async () => {
      const { input } = await createRegisteredUser();

      const wrongPassword = await loginUser({ email: input.email, password: "wrong-password" }).catch(
        (err: unknown) => err,
      );
      const unknownEmail = await loginUser({ email: uniqueEmail(), password: "wrong-password" }).catch(
        (err: unknown) => err,
      );

      expect(wrongPassword).toBeInstanceOf(UnauthorizedError);
      expect(unknownEmail).toBeInstanceOf(UnauthorizedError);
      expect(wrongPassword).toMatchObject({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid email or password",
      });
      expect(unknownEmail).toMatchObject({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid email or password",
      });
    });
  });

  describe("authenticateSession", () => {
    it("returns the user and no refreshed token while the token is fresher than 24 hours", async () => {
      const { registered, row } = await createRegisteredUser();
      const issuedAt = nowInSeconds() - RENEW_AFTER_SECONDS + 60;
      const token = signToken({
        sub: String(row.id),
        pwdAt: row.passwordChangedAt.getTime(),
        iat: issuedAt,
      });

      const session = await authenticateSession(token);

      expect(session.user).toEqual(registered.user);
      expect(session.refreshedToken).toBeNull();
    });

    it("renews the token once it is 24 hours old", async () => {
      const { registered, row } = await createRegisteredUser();
      const issuedAt = nowInSeconds() - RENEW_AFTER_SECONDS;
      const oldToken = signToken({
        sub: String(row.id),
        pwdAt: row.passwordChangedAt.getTime(),
        iat: issuedAt,
      });

      const session = await authenticateSession(oldToken);

      expect(session.user).toEqual(registered.user);
      expect(session.refreshedToken).toEqual(expect.any(String));
      expect(session.refreshedToken).not.toBe(oldToken);

      const refreshed = session.refreshedToken;
      if (!refreshed) throw new Error("Expected a refreshed token.");
      const refreshedPayload = decodePayload(refreshed);
      expect(refreshedPayload.iat).toBeGreaterThanOrEqual(issuedAt + RENEW_AFTER_SECONDS);
      expect(refreshedPayload.sub).toBe(String(row.id));
      expect(refreshedPayload.pwdAt).toBe(row.passwordChangedAt.getTime());

      const renewedSession = await authenticateSession(refreshed);
      expect(renewedSession.user).toEqual(registered.user);
      expect(renewedSession.refreshedToken).toBeNull();
    });

    it("rejects the token after the password change timestamp moves", async () => {
      const { registered } = await createRegisteredUser();
      const pool = await getPool();
      await pool.query(
        "UPDATE users SET password_changed_at = password_changed_at + interval '1 second' WHERE id = $1",
        [registered.user.id],
      );

      const error = await authenticateSession(registered.token).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error).toMatchObject({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });
    });

    it("rejects a token whose user no longer exists", async () => {
      const token = signToken({
        sub: "2147483647",
        pwdAt: Date.now(),
      });

      const error = await authenticateSession(token).catch((err: unknown) => err);

      expect(error).toBeInstanceOf(UnauthorizedError);
      expect(error).toMatchObject({ code: "UNAUTHORIZED_ERROR" });
    });

    it("rejects expired, tampered, wrongly signed and malformed tokens", async () => {
      const { registered, row } = await createRegisteredUser();
      const validPayload = {
        sub: String(row.id),
        pwdAt: row.passwordChangedAt.getTime(),
      };

      const expired = signToken(validPayload, -10);
      const tampered = `${registered.token}x`;
      const wrongSecret = jwt.sign(validPayload, "x".repeat(64), {
        algorithm: "HS256",
        expiresIn: TOKEN_TTL_SECONDS,
      });
      const nonNumericSubject = signToken({ ...validPayload, sub: "abc" });
      const zeroSubject = signToken({ ...validPayload, sub: "0" });

      const tokens = [expired, tampered, wrongSecret, nonNumericSubject, zeroSubject];
      for (const token of tokens) {
        await expect(authenticateSession(token)).rejects.toMatchObject({
          code: "UNAUTHORIZED_ERROR",
          message: "Invalid or expired session",
        });
      }
    });

    it("rejects a validly signed token whose pwdAt does not match the database", async () => {
      const { row } = await createRegisteredUser();
      const token = signToken({
        sub: String(row.id),
        pwdAt: row.passwordChangedAt.getTime() + 1,
      });

      await expect(authenticateSession(token)).rejects.toMatchObject({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });
    });
  });
});
