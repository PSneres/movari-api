import { randomUUID } from "node:crypto";
import request from "supertest";

import app from "../../src/app";
import { getPool } from "../../src/database/pool";
import { registerUser } from "../../src/modules/auth/auth.services";
import { TOKEN_COOKIE_NAME } from "../../src/modules/auth/auth.constants";
import { createCompany } from "../../src/modules/companies/companies.services";

const createdUserIds: number[] = [];
let userSequence = 0;

function uniqueEmail(): string {
  return `companies-route-${randomUUID()}@movari.test`;
}

async function createSession() {
  userSequence += 1;
  const { user, token } = await registerUser({
    name: `Company Route Owner ${userSequence}`,
    email: uniqueEmail(),
    password: "correct-horse-battery",
  });
  createdUserIds.push(user.id);
  return { user, token };
}

function cookieHeader(token: string): string {
  return `${TOKEN_COOKIE_NAME}=${token}`;
}

async function setMaxCompanies(userId: number, maxCompanies: number): Promise<void> {
  const pool = await getPool();
  await pool.query("UPDATE users SET max_companies = $1 WHERE id = $2", [maxCompanies, userId]);
}

async function countCompanies(ownerId: number): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM companies WHERE owner_id = $1",
    [ownerId],
  );
  return rows[0]?.count ?? 0;
}

async function setMaxMembers(companyId: number, maxMembers: number): Promise<void> {
  const pool = await getPool();
  await pool.query("UPDATE companies SET max_members = $1 WHERE id = $2", [maxMembers, companyId]);
}

async function countInvitations(companyId: number): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM company_members WHERE company_id = $1",
    [companyId],
  );
  return rows[0]?.count ?? 0;
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdUserIds.length === 0) return;
  const pool = await getPool();
  await pool.query("DELETE FROM companies WHERE owner_id = ANY($1::int[])", [createdUserIds]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [createdUserIds]);
  createdUserIds.length = 0;
}

async function addAcceptedMember(companyId: number, userId: number): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
     VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())
     RETURNING id`,
    [companyId, userId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Accepted member insertion returned no id.");
  return id;
}

async function addPendingInvitation(companyId: number, userId: number): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
     VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')
     RETURNING id`,
    [companyId, userId],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Pending invitation insertion returned no id.");
  return id;
}

describe("company routes", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  it("creates a company for the authenticated user and returns 201 with { company }", async () => {
    const { user, token } = await createSession();

    const response = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "  Padaria Central  ", ownerId: 999_999 });

    expect(response.status).toBe(201);
    expect(response.body).toEqual({
      company: {
        id: expect.any(Number),
        ownerId: user.id,
        name: "Padaria Central",
        maxMembers: 10,
        createdAt: expect.any(String),
      },
    });
    expect(Number.isNaN(Date.parse(response.body.company.createdAt))).toBe(false);
    expect(response.headers["ratelimit"]).toBeDefined();
    expect(String(response.headers["ratelimit-policy"])).toContain("120");

    const pool = await getPool();
    const { rows } = await pool.query(
      `SELECT id, owner_id AS "ownerId", name, max_members AS "maxMembers"
       FROM companies WHERE id = $1`,
      [response.body.company.id],
    );

    expect(rows[0]).toEqual({
      id: response.body.company.id,
      ownerId: user.id,
      name: "Padaria Central",
      maxMembers: 10,
    });
  });

  it("requires an authenticated session", async () => {
    const missing = await request(app)
      .post("/api/companies")
      .send({ name: "Padaria Central" });

    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({
      code: "UNAUTHORIZED_ERROR",
      message: "Invalid or expired session",
    });

    const invalid = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader("not-a-token"))
      .send({ name: "Padaria Central" });

    expect(invalid.status).toBe(401);
    expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
  });

  it("returns 400 BAD_REQUEST_ERROR for invalid bodies without creating a company", async () => {
    const { user, token } = await createSession();

    const invalidBodies = [
      {},
      { name: "" },
      { name: "   " },
      { name: "a".repeat(256) },
      { name: 42 },
      { name: "Loja;DROP" },
      { name: "Loja <script>" },
      { name: "Café 😀" },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .post("/api/companies")
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", randomUUID())
        .send(body);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: expect.any(String),
      });
    }

    expect(await countCompanies(user.id)).toBe(0);
  });

  it("returns 409 CONFLICT_ERROR when the owner reaches maxCompanies", async () => {
    const { user, token } = await createSession();
    await setMaxCompanies(user.id, 2);

    for (const name of ["Filial Um", "Filial Dois"]) {
      const response = await request(app)
        .post("/api/companies")
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", randomUUID())
        .send({ name });

      expect(response.status).toBe(201);
    }

    const blocked = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Filial Três" });

    expect(blocked.status).toBe(409);
    expect(blocked.body).toEqual({
      code: "CONFLICT_ERROR",
      message: "Company limit reached.",
    });
    expect(await countCompanies(user.id)).toBe(2);
  });

  it("returns 409 immediately when maxCompanies is zero", async () => {
    const { user, token } = await createSession();
    await setMaxCompanies(user.id, 0);

    const blocked = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Sem Vaga" });

    expect(blocked.status).toBe(409);
    expect(blocked.body).toEqual({
      code: "CONFLICT_ERROR",
      message: "Company limit reached.",
    });
    expect(await countCompanies(user.id)).toBe(0);
  });

  it("requires a valid Idempotency-Key header and creates nothing when it is missing or not a UUID", async () => {
    const { user, token } = await createSession();

    const missing = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .send({ name: "Padaria Central" });

    expect(missing.status).toBe(400);
    expect(missing.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });

    const invalid = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", "not-a-uuid")
      .send({ name: "Padaria Central" });

    expect(invalid.status).toBe(400);
    expect(invalid.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });
    expect(await countCompanies(user.id)).toBe(0);
  });

  it("rejects a repeated create with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED without duplicating", async () => {
    const { user, token } = await createSession();
    const key = randomUUID();

    const first = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(first.status).toBe(201);

    const repeated = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Outra Padaria" });

    expect(repeated.status).toBe(409);
    expect(repeated.body).toEqual({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "A request with this Idempotency-Key was already used.",
    });
    expect(await countCompanies(user.id)).toBe(1);
  });

  it("releases the key when company creation fails so the same key can be retried", async () => {
    const { user, token } = await createSession();
    await setMaxCompanies(user.id, 0);
    const key = randomUUID();

    const failed = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(failed.status).toBe(409);
    expect(failed.body).toEqual({
      code: "CONFLICT_ERROR",
      message: "Company limit reached.",
    });

    await setMaxCompanies(user.id, 1);

    const retried = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(retried.status).toBe(201);
    expect(await countCompanies(user.id)).toBe(1);
  });

  it("scopes the Idempotency-Key per user", async () => {
    const firstOwner = await createSession();
    const secondOwner = await createSession();
    const key = randomUUID();

    const first = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(firstOwner.token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Um" });

    expect(first.status).toBe(201);

    const second = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(secondOwner.token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Dois" });

    expect(second.status).toBe(201);

    const repeated = await request(app)
      .post("/api/companies")
      .set("Cookie", cookieHeader(firstOwner.token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Um" });

    expect(repeated.status).toBe(409);
    expect(repeated.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(await countCompanies(firstOwner.user.id)).toBe(1);
    expect(await countCompanies(secondOwner.user.id)).toBe(1);
  });

  it("deletes an owned company with name confirmation and returns 204 without a body", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const response = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Central" });

    expect(response.status).toBe(204);
    expect(response.text).toBe("");
    expect(await countCompanies(user.id)).toBe(0);
  });

  it("requires a valid Idempotency-Key and body name before deleting a company", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const missingKey = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .send({ name: "Padaria Central" });

    expect(missingKey.status).toBe(400);
    expect(missingKey.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });

    const invalidKey = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", "not-a-uuid")
      .send({ name: "Padaria Central" });

    expect(invalidKey.status).toBe(400);
    expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");

    const missingName = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({});

    expect(missingName.status).toBe(400);
    expect(missingName.body.code).toBe("BAD_REQUEST_ERROR");
    expect(await countCompanies(user.id)).toBe(1);
  });

  it("returns 400 for an invalid id route param without deleting the company", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    for (const id of ["abc", "0", "1.5"]) {
      const response = await request(app)
        .delete(`/api/companies/${id}`)
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", randomUUID())
        .send({ name: "Padaria Central" });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("BAD_REQUEST_ERROR");
    }

    expect(await countCompanies(user.id)).toBe(1);
    expect(user.id).toBe(company.ownerId);
  });

  it("returns 404 when the company does not exist or belongs to another owner", async () => {
    const owner = await createSession();
    const otherUser = await createSession();
    const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

    const notOwner = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(otherUser.token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Central" });

    expect(notOwner.status).toBe(404);
    expect(notOwner.body).toEqual({
      code: "NOT_FOUND_ERROR",
      message: "Company not found.",
    });

    const missing = await request(app)
      .delete("/api/companies/2147000000")
      .set("Cookie", cookieHeader(owner.token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Central" });

    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      code: "NOT_FOUND_ERROR",
      message: "Company not found.",
    });
    expect(await countCompanies(owner.user.id)).toBe(1);
  });

  it("returns 409 when the confirmation name does not match and keeps the company", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const response = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Outra Padaria" });

    expect(response.status).toBe(409);
    expect(response.body).toEqual({
      code: "CONFLICT_ERROR",
      message: "Company name does not match.",
    });
    expect(await countCompanies(user.id)).toBe(1);
  });

  it("releases the delete idempotency key after a name mismatch so the retry succeeds", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });
    const key = randomUUID();

    const failed = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Outra Padaria" });

    expect(failed.status).toBe(409);
    expect(await countCompanies(user.id)).toBe(1);

    const retried = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(retried.status).toBe(204);
    expect(await countCompanies(user.id)).toBe(0);
  });

  it("rejects a repeated delete with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });
    const key = randomUUID();

    const first = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(first.status).toBe(204);
    expect(await countCompanies(user.id)).toBe(0);

    const repeated = await request(app)
      .delete(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Central" });

    expect(repeated.status).toBe(409);
    expect(repeated.body).toEqual({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "A request with this Idempotency-Key was already used.",
    });
  });

  it("updates an owned company name and returns 200 with { company }", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const response = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "  Padaria Nova  ", ownerId: 999_999 });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({
      company: {
        id: company.id,
        ownerId: user.id,
        name: "Padaria Nova",
        maxMembers: 10,
        createdAt: expect.any(String),
      },
    });
    expect(Number.isNaN(Date.parse(response.body.company.createdAt))).toBe(false);
    expect(response.headers["ratelimit"]).toBeDefined();

    const pool = await getPool();
    const { rows } = await pool.query<{ name: string; ownerId: number }>(
      `SELECT name, owner_id AS "ownerId" FROM companies WHERE id = $1`,
      [company.id],
    );

    expect(rows[0]).toEqual({ name: "Padaria Nova", ownerId: user.id });
  });

  it("requires an authenticated session for update", async () => {
    const { user } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const missing = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Nova" });

    expect(missing.status).toBe(401);
    expect(missing.body).toEqual({
      code: "UNAUTHORIZED_ERROR",
      message: "Invalid or expired session",
    });

    const invalid = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader("not-a-token"))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Nova" });

    expect(invalid.status).toBe(401);
    expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");

    const pool = await getPool();
    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM companies WHERE id = $1",
      [company.id],
    );

    expect(rows[0]?.name).toBe("Padaria Central");
  });

  it("returns 400 for invalid bodies, invalid ids or a missing/invalid Idempotency-Key without updating", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });

    const invalidBodies = [
      {},
      { name: "" },
      { name: "   " },
      { name: "a".repeat(256) },
      { name: 42 },
      { name: "Loja;DROP" },
      { name: "Loja <script>" },
    ];

    for (const body of invalidBodies) {
      const response = await request(app)
        .patch(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", randomUUID())
        .send(body);

      expect(response.status).toBe(400);
      expect(response.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: expect.any(String),
      });
    }

    for (const id of ["abc", "0", "1.5"]) {
      const response = await request(app)
        .patch(`/api/companies/${id}`)
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", randomUUID())
        .send({ name: "Padaria Nova" });

      expect(response.status).toBe(400);
      expect(response.body.code).toBe("BAD_REQUEST_ERROR");
    }

    const missingKey = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .send({ name: "Padaria Nova" });

    expect(missingKey.status).toBe(400);
    expect(missingKey.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });

    const invalidKey = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", "not-a-uuid")
      .send({ name: "Padaria Nova" });

    expect(invalidKey.status).toBe(400);
    expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");

    const pool = await getPool();
    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM companies WHERE id = $1",
      [company.id],
    );

    expect(rows[0]?.name).toBe("Padaria Central");
  });

  it("does not consume the Idempotency-Key when validation fails before the idempotency middleware", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });
    const key = randomUUID();

    const invalid = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({});

    expect(invalid.status).toBe(400);

    const valid = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Nova" });

    expect(valid.status).toBe(200);
    expect(valid.body.company.name).toBe("Padaria Nova");
  });

  it("returns 404 when the company does not exist, belongs to another owner or the user is only a member", async () => {
    const owner = await createSession();
    const otherUser = await createSession();
    const member = await createSession();
    const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
    const pool = await getPool();

    await pool.query(
      `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
       VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
      [company.id, member.user.id],
    );

    for (const session of [otherUser, member]) {
      const response = await request(app)
        .patch(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(session.token))
        .set("Idempotency-Key", randomUUID())
        .send({ name: "Padaria Nova" });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });
    }

    const missing = await request(app)
      .patch("/api/companies/2147000000")
      .set("Cookie", cookieHeader(owner.token))
      .set("Idempotency-Key", randomUUID())
      .send({ name: "Padaria Nova" });

    expect(missing.status).toBe(404);
    expect(missing.body).toEqual({
      code: "NOT_FOUND_ERROR",
      message: "Company not found.",
    });

    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM companies WHERE id = $1",
      [company.id],
    );

    expect(rows[0]?.name).toBe("Padaria Central");
  });

  it("releases the update idempotency key after a failed request so the retry succeeds", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });
    const key = randomUUID();

    const failed = await request(app)
      .patch("/api/companies/2147000000")
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Nova" });

    expect(failed.status).toBe(404);

    const retried = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Nova" });

    expect(retried.status).toBe(200);
    expect(retried.body.company.name).toBe("Padaria Nova");
  });

  it("rejects a repeated update with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED without updating again", async () => {
    const { user, token } = await createSession();
    const company = await createCompany({ ownerId: user.id, name: "Padaria Central" });
    const key = randomUUID();

    const first = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Padaria Nova" });

    expect(first.status).toBe(200);

    const repeated = await request(app)
      .patch(`/api/companies/${company.id}`)
      .set("Cookie", cookieHeader(token))
      .set("Idempotency-Key", key)
      .send({ name: "Outra Padaria" });

    expect(repeated.status).toBe(409);
    expect(repeated.body).toEqual({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "A request with this Idempotency-Key was already used.",
    });

    const pool = await getPool();
    const { rows } = await pool.query<{ name: string }>(
      "SELECT name FROM companies WHERE id = $1",
      [company.id],
    );

    expect(rows[0]?.name).toBe("Padaria Nova");
  });

  describe("POST /api/companies/:id/members", () => {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const TOLERANCE_MS = 10_000;

    it("creates a pending invitation for the owner and returns 201 with { member }", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id, companyId: 999_999, ownerId: 999_999 });

      expect(response.status).toBe(201);
      expect(response.body).toEqual({
        member: {
          id: expect.any(Number),
          companyId: company.id,
          userId: invited.user.id,
          status: "PENDING",
          invitedAt: expect.any(String),
          expiresAt: expect.any(String),
          joinedAt: null,
        },
      });
      const invitedAt = Date.parse(response.body.member.invitedAt);
      const expiresAt = Date.parse(response.body.member.expiresAt);
      expect(Number.isNaN(invitedAt)).toBe(false);
      expect(Number.isNaN(expiresAt)).toBe(false);
      const validFor = expiresAt - invitedAt;
      expect(validFor).toBeGreaterThan(SEVEN_DAYS_MS - TOLERANCE_MS);
      expect(validFor).toBeLessThanOrEqual(SEVEN_DAYS_MS + TOLERANCE_MS);
      expect(response.headers["ratelimit"]).toBeDefined();

      const pool = await getPool();
      const { rows } = await pool.query(
        `SELECT id, company_id AS "companyId", user_id AS "userId", status, joined_at AS "joinedAt"
         FROM company_members WHERE id = $1`,
        [response.body.member.id],
      );

      expect(rows[0]).toEqual({
        id: response.body.member.id,
        companyId: company.id,
        userId: invited.user.id,
        status: "PENDING",
        joinedAt: null,
      });
    });

    it("requires an authenticated session to invite a member", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const missing = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader("not-a-token"))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("returns 400 for invalid bodies, invalid ids or a missing/invalid Idempotency-Key without inviting", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const invalidBodies = [
        {},
        { userId: "5" },
        { userId: true },
        { userId: [5] },
        { userId: 0 },
        { userId: -1 },
        { userId: 1.5 },
        { userId: null },
        { userId: "abc" },
      ];

      for (const body of invalidBodies) {
        const response = await request(app)
          .post(`/api/companies/${company.id}/members`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", randomUUID())
          .send(body);

        expect(response.status).toBe(400);
        expect(response.body).toEqual({
          code: "BAD_REQUEST_ERROR",
          message: expect.any(String),
        });
      }

      for (const id of ["abc", "0", "1.5"]) {
        const response = await request(app)
          .post(`/api/companies/${id}/members`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", randomUUID())
          .send({ userId: invited.user.id });

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
      }

      const missingKey = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .send({ userId: invited.user.id });

      expect(missingKey.status).toBe(400);
      expect(missingKey.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: "Idempotency-Key header is required and must be a valid UUID.",
      });

      const invalidKey = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", "not-a-uuid")
        .send({ userId: invited.user.id });

      expect(invalidKey.status).toBe(400);
      expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("does not consume the Idempotency-Key when invitation validation fails before the idempotency middleware", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const key = randomUUID();

      const invalid = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({});

      expect(invalid.status).toBe(400);

      const valid = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({ userId: invited.user.id });

      expect(valid.status).toBe(201);
      expect(valid.body.member.userId).toBe(invited.user.id);
    });

    it("returns 404 when the company does not exist, belongs to another owner or the requester is only a member", async () => {
      const owner = await createSession();
      const other = await createSession();
      const member = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, member.user.id],
      );

      for (const session of [other, member]) {
        const response = await request(app)
          .post(`/api/companies/${company.id}/members`)
          .set("Cookie", cookieHeader(session.token))
          .set("Idempotency-Key", randomUUID())
          .send({ userId: invited.user.id });

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          code: "NOT_FOUND_ERROR",
          message: "Company not found.",
        });
      }

      const missing = await request(app)
        .post("/api/companies/2147000000/members")
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });

      const { rows } = await pool.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM company_members WHERE company_id = $1 AND user_id = $2",
        [company.id, invited.user.id],
      );
      expect(rows[0]).toEqual({ count: 0 });
    });

    it("returns 409 when the owner tries to invite themselves", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: owner.user.id });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "The company owner cannot be added as a member.",
      });
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("returns 404 when the invited user does not exist", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: 2_147_000_000 });

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "User not found.",
      });
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("returns 409 when the user is already an accepted member", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, invited.user.id],
      );

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "User is already a member of this company.",
      });
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("returns 409 when an unexpired pending invitation already exists and keeps it unchanged", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();

      const pending = await pool.query<{ id: number; expiresAt: Date }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')
         RETURNING id, expires_at AS "expiresAt"`,
        [company.id, invited.user.id],
      );

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "An invitation is already pending for this user.",
      });

      const { rows } = await pool.query<{ id: number; expiresAt: Date }>(
        `SELECT id, expires_at AS "expiresAt"
         FROM company_members WHERE company_id = $1 AND user_id = $2`,
        [company.id, invited.user.id],
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(pending.rows[0]?.id);
      expect(rows[0]?.expiresAt.getTime()).toBe(pending.rows[0]?.expiresAt.getTime());
    });

    it("replaces an expired pending invitation and returns 201 with the new member", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 1);
      const pool = await getPool();

      const expired = await pool.query<{ id: number }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '8 days', clock_timestamp() - interval '1 day')
         RETURNING id`,
        [company.id, invited.user.id],
      );
      const oldId = expired.rows[0]?.id;

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(response.status).toBe(201);
      expect(response.body.member.id).not.toBe(oldId);
      expect(response.body.member.status).toBe("PENDING");
      expect(Date.parse(response.body.member.expiresAt)).toBeGreaterThan(Date.now());

      const { rows } = await pool.query<{ id: number }>(
        "SELECT id FROM company_members WHERE company_id = $1 AND user_id = $2",
        [company.id, invited.user.id],
      );
      expect(rows).toEqual([{ id: response.body.member.id }]);
    });

    it("returns 409 when the company reached its member limit, counting accepted members", async () => {
      const owner = await createSession();
      const member = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 1);
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, member.user.id],
      );

      const response = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Members limit reached.",
      });
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("releases the invite idempotency key after a failed request so the retry succeeds", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const key = randomUUID();

      const failed = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({ userId: 2_147_000_000 });

      expect(failed.status).toBe(404);
      expect(failed.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "User not found.",
      });

      const retried = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({ userId: invited.user.id });

      expect(retried.status).toBe(201);
      expect(retried.body.member.userId).toBe(invited.user.id);
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("rejects a repeated invite with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED without duplicating", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const key = randomUUID();

      const first = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({ userId: invited.user.id });

      expect(first.status).toBe(201);

      const repeated = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key)
        .send({ userId: invited.user.id });

      expect(repeated.status).toBe(409);
      expect(repeated.body).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "A request with this Idempotency-Key was already used.",
      });
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("removes pending invitations when the company is deleted", async () => {
      const owner = await createSession();
      const invited = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const invitedResponse = await request(app)
        .post(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ userId: invited.user.id });

      expect(invitedResponse.status).toBe(201);
      expect(await countInvitations(company.id)).toBe(1);

      const deleted = await request(app)
        .delete(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID())
        .send({ name: "Padaria Central" });

      expect(deleted.status).toBe(204);
      expect(await countInvitations(company.id)).toBe(0);
    });
  });

  describe("GET /api/companies", () => {
    it("returns owned and accepted-member companies with roles and excludes pending or expired invitations", async () => {
      const owner = await createSession();
      const member = await createSession();
      const outsider = await createSession();
      const shared = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const memberOwned = await createCompany({ ownerId: member.user.id, name: "Loja da Esquina" });
      const pendingCompany = await createCompany({ ownerId: owner.user.id, name: "Mercado Bairro" });
      const expiredCompany = await createCompany({ ownerId: outsider.user.id, name: "Sem Acesso" });
      await createCompany({ ownerId: outsider.user.id, name: "Outra Empresa" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [shared.id, member.user.id],
      );
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [pendingCompany.id, member.user.id],
      );
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '2 days', clock_timestamp() - interval '1 day')`,
        [expiredCompany.id, member.user.id],
      );

      const response = await request(app)
        .get("/api/companies")
        .set("Cookie", cookieHeader(member.token));

      expect(response.status).toBe(200);
      expect(response.headers["ratelimit"]).toBeDefined();
      expect(response.body).toEqual({
        companies: [
          {
            id: shared.id,
            ownerId: owner.user.id,
            name: "Padaria Central",
            maxMembers: 10,
            createdAt: expect.any(String),
            role: "MEMBER",
          },
          {
            id: memberOwned.id,
            ownerId: member.user.id,
            name: "Loja da Esquina",
            maxMembers: 10,
            createdAt: expect.any(String),
            role: "OWNER",
          },
        ],
      });
      expect(Number.isNaN(Date.parse(response.body.companies[0].createdAt))).toBe(false);
    });

    it("returns an empty list when the user has no companies or memberships", async () => {
      const { token } = await createSession();

      const response = await request(app)
        .get("/api/companies")
        .set("Cookie", cookieHeader(token));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ companies: [] });
    });

    it("requires an authenticated session", async () => {
      const missing = await request(app).get("/api/companies");

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .get("/api/companies")
        .set("Cookie", cookieHeader("not-a-token"));

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
    });

    it("does not require or validate an Idempotency-Key header", async () => {
      const { token } = await createSession();

      const response = await request(app)
        .get("/api/companies")
        .set("Cookie", cookieHeader(token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ companies: [] });
    });
  });

  describe("GET /api/companies/:id", () => {
    it("returns the company with role OWNER for its owner", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(owner.token));

      expect(response.status).toBe(200);
      expect(response.headers["ratelimit"]).toBeDefined();
      expect(response.body).toEqual({
        company: {
          id: company.id,
          ownerId: owner.user.id,
          name: "Padaria Central",
          maxMembers: 10,
          createdAt: expect.any(String),
          role: "OWNER",
        },
      });
      expect(Number.isNaN(Date.parse(response.body.company.createdAt))).toBe(false);
    });

    it("returns the company with role MEMBER for an accepted member", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, member.user.id],
      );

      const response = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        company: {
          id: company.id,
          ownerId: owner.user.id,
          name: "Padaria Central",
          maxMembers: 10,
          createdAt: expect.any(String),
          role: "MEMBER",
        },
      });
    });

    it("requires an authenticated session", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const missing = await request(app).get(`/api/companies/${company.id}`);

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader("not-a-token"));

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
    });

    it("returns 400 BAD_REQUEST_ERROR for invalid company ids", async () => {
      const { token } = await createSession();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const response = await request(app)
          .get(`/api/companies/${rawId}`)
          .set("Cookie", cookieHeader(token));

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
        expect(response.body.company).toBeUndefined();
      }
    });

    it("returns 404 for a missing company, another owner's company or a pending invitation", async () => {
      const owner = await createSession();
      const member = await createSession();
      const outsider = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [company.id, member.user.id],
      );

      const expectedNotFound = {
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      };

      const missing = await request(app)
        .get("/api/companies/2147483647")
        .set("Cookie", cookieHeader(owner.token));
      expect(missing.status).toBe(404);
      expect(missing.body).toEqual(expectedNotFound);

      const notOwner = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(outsider.token));
      expect(notOwner.status).toBe(404);
      expect(notOwner.body).toEqual(expectedNotFound);

      const pending = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));
      expect(pending.status).toBe(404);
      expect(pending.body).toEqual(expectedNotFound);
    });

    it("returns 404 for an expired pending invitation", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '2 days', clock_timestamp() - interval '1 day')`,
        [company.id, member.user.id],
      );

      const response = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });
    });

    it("does not require or validate an Idempotency-Key header", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(response.status).toBe(200);
      expect(response.body.company.id).toBe(company.id);
    });
  });

  describe("GET /api/companies/:id/members", () => {
    it("returns accepted members and pending invitations when the requester is the owner", async () => {
      const owner = await createSession();
      const accepted = await createSession();
      const pending = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const acceptedId = await addAcceptedMember(company.id, accepted.user.id);
      const pendingId = await addPendingInvitation(company.id, pending.user.id);

      const response = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token));

      expect(response.status).toBe(200);
      expect(response.headers["ratelimit"]).toBeDefined();
      expect(response.body.members).toHaveLength(2);
      expect(response.body).toEqual({
        members: expect.arrayContaining([
          {
            id: acceptedId,
            companyId: company.id,
            userId: accepted.user.id,
            status: "ACCEPTED",
            invitedAt: expect.any(String),
            expiresAt: null,
            joinedAt: expect.any(String),
          },
          {
            id: pendingId,
            companyId: company.id,
            userId: pending.user.id,
            status: "PENDING",
            invitedAt: expect.any(String),
            expiresAt: expect.any(String),
            joinedAt: null,
          },
        ]),
      });
      for (const member of response.body.members) {
        expect("expired" in member).toBe(false);
        expect(Number.isNaN(Date.parse(member.invitedAt))).toBe(false);
      }
    });

    it("returns only accepted members when the requester is an accepted member", async () => {
      const owner = await createSession();
      const requester = await createSession();
      const otherAccepted = await createSession();
      const pending = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const requesterId = await addAcceptedMember(company.id, requester.user.id);
      const otherAcceptedId = await addAcceptedMember(company.id, otherAccepted.user.id);
      await addPendingInvitation(company.id, pending.user.id);

      const response = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(requester.token));

      expect(response.status).toBe(200);
      expect(response.body.members).toHaveLength(2);
      expect(response.body.members).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: requesterId, userId: requester.user.id, status: "ACCEPTED" }),
          expect.objectContaining({ id: otherAcceptedId, userId: otherAccepted.user.id, status: "ACCEPTED" }),
        ]),
      );
      expect(response.body.members.every((member: { status: string }) => member.status === "ACCEPTED")).toBe(true);
      expect(response.body.members.some((member: { userId: number }) => member.userId === pending.user.id)).toBe(false);
      expect(response.body.members.some((member: { userId: number }) => member.userId === owner.user.id)).toBe(false);
    });

    it("returns an empty list for the owner when the company has no members or invitations", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ members: [] });
    });

    it("returns 404 for a pending invitee, an outsider or a member of another company", async () => {
      const owner = await createSession();
      const pending = await createSession();
      const outsider = await createSession();
      const otherOwner = await createSession();
      const otherMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const otherCompany = await createCompany({ ownerId: otherOwner.user.id, name: "Loja da Esquina" });
      await addPendingInvitation(company.id, pending.user.id);
      await addAcceptedMember(otherCompany.id, otherMember.user.id);

      const expectedNotFound = {
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      };

      const pendingResponse = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(pending.token));
      expect(pendingResponse.status).toBe(404);
      expect(pendingResponse.body).toEqual(expectedNotFound);

      const outsiderResponse = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(outsider.token));
      expect(outsiderResponse.status).toBe(404);
      expect(outsiderResponse.body).toEqual(expectedNotFound);

      const otherMemberResponse = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(otherMember.token));
      expect(otherMemberResponse.status).toBe(404);
      expect(otherMemberResponse.body).toEqual(expectedNotFound);
    });

    it("returns 404 when the company does not exist", async () => {
      const { token } = await createSession();

      const response = await request(app)
        .get("/api/companies/2147483647/members")
        .set("Cookie", cookieHeader(token));

      expect(response.status).toBe(404);
      expect(response.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });
    });

    it("requires an authenticated session", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const missing = await request(app).get(`/api/companies/${company.id}/members`);

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader("not-a-token"));

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
    });

    it("returns 400 BAD_REQUEST_ERROR for invalid company ids", async () => {
      const { token } = await createSession();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const response = await request(app)
          .get(`/api/companies/${rawId}/members`)
          .set("Cookie", cookieHeader(token));

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
        expect(response.body.members).toBeUndefined();
      }
    });

    it("does not require or validate an Idempotency-Key header", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ members: [] });
    });
  });

  describe("DELETE /api/companies/:id/members/me", () => {
    it("lets an accepted member leave with 204 and revokes access", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);

      const missingSession = await request(app)
        .delete(`/api/companies/${company.id}/members/me`);
      expect(missingSession.status).toBe(401);
      expect(missingSession.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalidSession = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader("not-a-token"))
        .set("Idempotency-Key", randomUUID());
      expect(invalidSession.status).toBe(401);
      expect(invalidSession.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(await countInvitations(company.id)).toBe(1);

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(204);
      expect(response.text).toBe("");
      expect(await countInvitations(company.id)).toBe(0);

      const companyAfter = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));
      expect(companyAfter.status).toBe(404);
      expect(companyAfter.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });

      const listAfter = await request(app)
        .get("/api/companies")
        .set("Cookie", cookieHeader(member.token));
      expect(listAfter.status).toBe(200);
      expect(listAfter.body).toEqual({ companies: [] });
    });

    it("returns 400 for invalid company ids without consuming a valid Idempotency-Key", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);
      const key = randomUUID();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const response = await request(app)
          .delete(`/api/companies/${rawId}/members/me`)
          .set("Cookie", cookieHeader(member.token))
          .set("Idempotency-Key", key);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
      }
      expect(await countInvitations(company.id)).toBe(1);

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", key);

      expect(response.status).toBe(204);
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("requires a valid Idempotency-Key and keeps the membership when it is missing or invalid", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);

      const missingKey = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token));

      expect(missingKey.status).toBe(400);
      expect(missingKey.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: "Idempotency-Key header is required and must be a valid UUID.",
      });

      const invalidKey = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(invalidKey.status).toBe(400);
      expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");
      expect(await countInvitations(company.id)).toBe(1);

      const companyStillAccessible = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));
      expect(companyStillAccessible.status).toBe(200);
      expect(companyStillAccessible.body.company.role).toBe("MEMBER");
    });

    it("returns 409 when the owner tries to leave and releases the key", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const key = randomUUID();

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await request(app)
          .delete(`/api/companies/${company.id}/members/me`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", key);

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
          code: "CONFLICT_ERROR",
          message: "Company owner cannot leave their own company.",
        });
      }

      const companyStillExists = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(owner.token));
      expect(companyStillExists.status).toBe(200);
      expect(companyStillExists.body.company.role).toBe("OWNER");
    });

    it("returns 404 for pending invitees, outsiders, members of other companies and missing companies", async () => {
      const owner = await createSession();
      const pending = await createSession();
      const outsider = await createSession();
      const otherOwner = await createSession();
      const otherMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const otherCompany = await createCompany({ ownerId: otherOwner.user.id, name: "Loja da Esquina" });
      await addPendingInvitation(company.id, pending.user.id);
      await addAcceptedMember(otherCompany.id, otherMember.user.id);

      for (const session of [pending, outsider, otherMember]) {
        const response = await request(app)
          .delete(`/api/companies/${company.id}/members/me`)
          .set("Cookie", cookieHeader(session.token))
          .set("Idempotency-Key", randomUUID());

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          code: "NOT_FOUND_ERROR",
          message: "Company not found.",
        });
      }
      expect(await countInvitations(company.id)).toBe(1);

      const missing = await request(app)
        .delete("/api/companies/2147483647/members/me")
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });
    });

    it("rejects a repeated leave with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);
      const key = randomUUID();

      const first = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", key);

      expect(first.status).toBe(204);
      expect(await countInvitations(company.id)).toBe(0);

      const repeated = await request(app)
        .delete(`/api/companies/${company.id}/members/me`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", key);

      expect(repeated.status).toBe(409);
      expect(repeated.body).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "A request with this Idempotency-Key was already used.",
      });
    });
  });

  describe("DELETE /api/companies/:id/members/:userId", () => {
    it("removes an accepted member for the owner with 204 and revokes access", async () => {
      const owner = await createSession();
      const member = await createSession();
      const otherMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);
      await addAcceptedMember(company.id, otherMember.user.id);

      const missingKey = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token));

      expect(missingKey.status).toBe(400);
      expect(missingKey.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: "Idempotency-Key header is required and must be a valid UUID.",
      });

      const invalidKey = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(invalidKey.status).toBe(400);
      expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");
      expect(await countInvitations(company.id)).toBe(2);

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(204);
      expect(response.text).toBe("");
      expect(await countInvitations(company.id)).toBe(1);

      const removedAccess = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));
      expect(removedAccess.status).toBe(404);
      expect(removedAccess.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });

      const remainingAccess = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(otherMember.token));
      expect(remainingAccess.status).toBe(200);
      expect(remainingAccess.body.company.role).toBe("MEMBER");
    });

    it("removes a pending invitation for the owner with 204", async () => {
      const owner = await createSession();
      const invitee = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addPendingInvitation(company.id, invitee.user.id);

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/${invitee.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(204);
      expect(response.text).toBe("");
      expect(await countInvitations(company.id)).toBe(0);

      const inviteeAccess = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(invitee.token));
      expect(inviteeAccess.status).toBe(404);
      expect(inviteeAccess.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });
    });

    it("returns 409 when the owner tries to remove themselves and keeps the company", async () => {
      const owner = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/${owner.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Company owner cannot be removed.",
      });

      const companyStillExists = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(owner.token));
      expect(companyStillExists.status).toBe(200);
    });

    it("returns 403 when an accepted member tries to remove another member or themselves", async () => {
      const owner = await createSession();
      const requester = await createSession();
      const target = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, requester.user.id);
      await addAcceptedMember(company.id, target.user.id);

      for (const targetId of [target.user.id, requester.user.id]) {
        const response = await request(app)
          .delete(`/api/companies/${company.id}/members/${targetId}`)
          .set("Cookie", cookieHeader(requester.token))
          .set("Idempotency-Key", randomUUID());

        expect(response.status).toBe(403);
        expect(response.body).toEqual({
          code: "FORBIDDEN_ERROR",
          message: "Only the company owner can remove members.",
        });
      }
      expect(await countInvitations(company.id)).toBe(2);
    });

    it("returns 404 for pending invitees, outsiders and members of other companies as requester", async () => {
      const owner = await createSession();
      const pending = await createSession();
      const outsider = await createSession();
      const otherOwner = await createSession();
      const otherMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const otherCompany = await createCompany({ ownerId: otherOwner.user.id, name: "Loja da Esquina" });
      await addPendingInvitation(company.id, pending.user.id);
      await addAcceptedMember(otherCompany.id, otherMember.user.id);

      for (const session of [pending, outsider, otherMember]) {
        const response = await request(app)
          .delete(`/api/companies/${company.id}/members/${owner.user.id}`)
          .set("Cookie", cookieHeader(session.token))
          .set("Idempotency-Key", randomUUID());

        expect(response.status).toBe(404);
        expect(response.body).toEqual({
          code: "NOT_FOUND_ERROR",
          message: "Company not found.",
        });
      }
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("returns 404 when the company or the target member does not exist", async () => {
      const owner = await createSession();
      const nonMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });

      const missingCompany = await request(app)
        .delete(`/api/companies/2147483647/members/${nonMember.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", randomUUID());

      expect(missingCompany.status).toBe(404);
      expect(missingCompany.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });

      for (const targetId of [nonMember.user.id, 2147483647]) {
        const missingMember = await request(app)
          .delete(`/api/companies/${company.id}/members/${targetId}`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", randomUUID());

        expect(missingMember.status).toBe(404);
        expect(missingMember.body).toEqual({
          code: "NOT_FOUND_ERROR",
          message: "User not found.",
        });
      }
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("requires an authenticated session", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);

      const missing = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader("not-a-token"))
        .set("Idempotency-Key", randomUUID());

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(await countInvitations(company.id)).toBe(1);
    });

    it("returns 400 for invalid company or user ids without consuming a valid Idempotency-Key", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);
      const key = randomUUID();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const invalidCompany = await request(app)
          .delete(`/api/companies/${rawId}/members/${member.user.id}`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", key);
        expect(invalidCompany.status).toBe(400);
        expect(invalidCompany.body.code).toBe("BAD_REQUEST_ERROR");

        const invalidUser = await request(app)
          .delete(`/api/companies/${company.id}/members/${rawId}`)
          .set("Cookie", cookieHeader(owner.token))
          .set("Idempotency-Key", key);
        expect(invalidUser.status).toBe(400);
        expect(invalidUser.body.code).toBe("BAD_REQUEST_ERROR");
      }
      expect(await countInvitations(company.id)).toBe(1);

      const response = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key);

      expect(response.status).toBe(204);
      expect(await countInvitations(company.id)).toBe(0);
    });

    it("releases the key after a failed removal and rejects a repeated key after success", async () => {
      const owner = await createSession();
      const member = await createSession();
      const nonMember = await createSession();
      const company = await createCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.user.id);
      const key = randomUUID();

      const failed = await request(app)
        .delete(`/api/companies/${company.id}/members/${nonMember.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key);

      expect(failed.status).toBe(404);
      expect(failed.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "User not found.",
      });
      expect(await countInvitations(company.id)).toBe(1);

      const removed = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key);

      expect(removed.status).toBe(204);
      expect(await countInvitations(company.id)).toBe(0);

      const repeated = await request(app)
        .delete(`/api/companies/${company.id}/members/${member.user.id}`)
        .set("Cookie", cookieHeader(owner.token))
        .set("Idempotency-Key", key);

      expect(repeated.status).toBe(409);
      expect(repeated.body).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "A request with this Idempotency-Key was already used.",
      });
    });
  });
});
