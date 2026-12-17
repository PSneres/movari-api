import { randomUUID } from "node:crypto";
import request from "supertest";

import app from "../../src/app";
import { getPool } from "../../src/database/pool";
import { TOKEN_COOKIE_NAME } from "../../src/modules/auth/auth.constants";

const createdEmails = new Set<string>();
let userSequence = 0;
let ipSequence = 0;

function nextIp(): string {
  ipSequence += 1;
  return `198.51.100.${ipSequence}`;
}

function uniqueEmail(): string {
  const email = `auth-route-${randomUUID()}@movari.test`;
  createdEmails.add(email);
  return email;
}

function newRegistration() {
  userSequence += 1;
  return {
    name: `Route User ${userSequence}`,
    email: uniqueEmail(),
    password: "correct-horse-battery",
  };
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

function cookieHeader(token: string): string {
  return `${TOKEN_COOKIE_NAME}=${token}`;
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdEmails.size === 0) return;

  const pool = await getPool();
  await pool.query("DELETE FROM users WHERE email = ANY($1)", [[...createdEmails]]);
  createdEmails.clear();
}

describe("auth routes", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  it("mounts /api/auth and supports register, me, logout and login end to end", async () => {
    const input = newRegistration();

    const registered = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", nextIp())
      .send(input);

    expect(registered.status).toBe(201);
    expect(registered.body.user).toMatchObject({ name: input.name, email: input.email });
    const registerCookie = getSetCookieHeaders(registered.headers)[0];
    if (!registerCookie) throw new Error("Expected a Set-Cookie header on register.");
    const registerToken = tokenFromSetCookie(registerCookie);

    const me = await request(app)
      .get("/api/auth/me")
      .set("X-Forwarded-For", nextIp())
      .set("Cookie", cookieHeader(registerToken));

    expect(me.status).toBe(200);
    expect(me.body).toEqual({ user: registered.body.user });
    expect(getSetCookieHeaders(me.headers)).toHaveLength(0);

    const logout = await request(app).post("/api/auth/logout").set("Cookie", cookieHeader(registerToken));

    expect(logout.status).toBe(204);
    expect(logout.text).toBe("");
    const logoutCookie = getSetCookieHeaders(logout.headers)[0];
    expect(logoutCookie).toContain(`${TOKEN_COOKIE_NAME}=;`);
    expect(logoutCookie).toContain("Path=/api");
    expect(logoutCookie).toMatch(/Expires=Thu, 01 Jan 1970/);

    const loggedIn = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", nextIp())
      .send({ email: input.email, password: input.password });

    expect(loggedIn.status).toBe(200);
    expect(loggedIn.body).toEqual({ user: registered.body.user });
    const loginCookie = getSetCookieHeaders(loggedIn.headers)[0];
    if (!loginCookie) throw new Error("Expected a Set-Cookie header on login.");
    const loginToken = tokenFromSetCookie(loginCookie);
    expect(loginToken.length).toBeGreaterThan(0);

    const meAfterLogin = await request(app)
      .get("/api/auth/me")
      .set("X-Forwarded-For", nextIp())
      .set("Cookie", cookieHeader(loginToken));

    expect(meAfterLogin.status).toBe(200);
    expect(meAfterLogin.body).toEqual({ user: registered.body.user });
  });

  it("returns 401 from /me without a session cookie and 404 for unknown paths", async () => {
    const me = await request(app).get("/api/auth/me").set("X-Forwarded-For", nextIp());
    const unknown = await request(app).get("/api/auth/unknown").set("X-Forwarded-For", nextIp());

    expect(me.status).toBe(401);
    expect(me.body).toEqual({
      code: "UNAUTHORIZED_ERROR",
      message: "Invalid or expired session",
    });
    expect(unknown.status).toBe(404);
    expect(unknown.body).toEqual({
      code: "NOT_FOUND_ERROR",
      message: expect.any(String),
    });
  });

  it("limits registration to 5 requests per hour per IP with the 429 error shape", async () => {
    const limitedIp = "203.0.113.10";

    for (let attempt = 1; attempt <= 5; attempt += 1) {
      const response = await request(app)
        .post("/api/auth/register")
        .set("X-Forwarded-For", limitedIp)
        .send({ name: "A", email: "invalid", password: "short" });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("BAD_REQUEST_ERROR");
    }

    const blocked = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", limitedIp)
      .send(newRegistration());

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      code: "TOO_MANY_REQUESTS_ERROR",
      message: "Too many requests.",
    });

    const otherIp = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", "203.0.113.11")
      .send({ name: "A", email: "invalid", password: "short" });

    expect(otherIp.status).toBe(400);
  });

  it("limits login to 10 requests per minute per IP and email with the 429 error shape", async () => {
    const input = newRegistration();
    const registered = await request(app)
      .post("/api/auth/register")
      .set("X-Forwarded-For", nextIp())
      .send(input);
    expect(registered.status).toBe(201);

    const limitedIp = "203.0.113.20";

    for (let attempt = 1; attempt <= 10; attempt += 1) {
      const response = await request(app)
        .post("/api/auth/login")
        .set("X-Forwarded-For", limitedIp)
        .send({ email: input.email, password: "wrong-password" });

      expect(response.status).toBe(401);
      expect(response.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(getSetCookieHeaders(response.headers)).toHaveLength(0);
    }

    const blocked = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", limitedIp)
      .send({ email: input.email, password: input.password });

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      code: "TOO_MANY_REQUESTS_ERROR",
      message: "Too many requests.",
    });
    expect(getSetCookieHeaders(blocked.headers)).toHaveLength(0);

    const otherEmailSameIp = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", limitedIp)
      .send({ email: uniqueEmail(), password: "wrong-password" });

    expect(otherEmailSameIp.status).toBe(401);

    const sameEmailOtherIp = await request(app)
      .post("/api/auth/login")
      .set("X-Forwarded-For", "203.0.113.21")
      .send({ email: input.email, password: "wrong-password" });

    expect(sameEmailOtherIp.status).toBe(401);
  });
});
