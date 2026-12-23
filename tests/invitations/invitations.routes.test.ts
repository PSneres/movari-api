import { randomUUID } from "node:crypto";
import request from "supertest";

import app from "../../src/app";
import { getPool } from "../../src/database/pool";
import { registerUser } from "../../src/modules/auth/auth.services";
import { TOKEN_COOKIE_NAME } from "../../src/modules/auth/auth.constants";
import { insertCompany } from "../../src/modules/companies/companies.repositories";

const createdUserIds: number[] = [];
let userSequence = 0;

async function createSession() {
  userSequence += 1;
  const { user, token } = await registerUser({
    name: `Invitation Route User ${userSequence}`,
    email: `invitations-route-${randomUUID()}@movari.test`,
    password: "correct-horse-battery",
  });
  createdUserIds.push(user.id);
  return { user, token };
}

function cookieHeader(token: string): string {
  return `${TOKEN_COOKIE_NAME}=${token}`;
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

async function addPendingInvitation(
  companyId: number,
  userId: number,
  invitedAgo: string,
  expiresIn: string,
): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ id: number }>(
    `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
     VALUES ($1, $2, 'PENDING', clock_timestamp() - $3::interval, clock_timestamp() + $4::interval)
     RETURNING id`,
    [companyId, userId, invitedAgo, expiresIn],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error("Pending invitation insertion returned no id.");
  return id;
}

async function findMemberRow(companyId: number, userId: number) {
  const pool = await getPool();
  const { rows } = await pool.query<{
    id: number;
    status: string;
    expiresAt: Date | null;
    joinedAt: Date | null;
  }>(
    `SELECT id, status, expires_at AS "expiresAt", joined_at AS "joinedAt"
     FROM company_members
     WHERE company_id = $1 AND user_id = $2`,
    [companyId, userId],
  );
  return rows[0] ?? null;
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdUserIds.length === 0) return;
  const pool = await getPool();
  await pool.query("DELETE FROM companies WHERE owner_id = ANY($1::int[])", [createdUserIds]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [createdUserIds]);
  createdUserIds.length = 0;
}

describe("invitation routes", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("GET /api/invitations", () => {
    it("returns only the authenticated user's pending, unexpired invitations in order", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const otherUser = await createSession();
      const firstCompany = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const secondCompany = await insertCompany({ ownerId: owner.user.id, name: "Loja da Esquina" });
      const acceptedCompany = await insertCompany({ ownerId: owner.user.id, name: "Mercado Bom" });
      const otherUsersCompany = await insertCompany({ ownerId: owner.user.id, name: "Outra Empresa" });
      const expiredCompany = await insertCompany({ ownerId: owner.user.id, name: "Convite Expirado" });

      const firstId = await addPendingInvitation(firstCompany.id, recipient.user.id, "2 days", "5 days");
      const secondId = await addPendingInvitation(secondCompany.id, recipient.user.id, "1 day", "6 days");
      await addAcceptedMember(acceptedCompany.id, recipient.user.id);
      await addPendingInvitation(otherUsersCompany.id, otherUser.user.id, "1 day", "6 days");
      await addPendingInvitation(expiredCompany.id, recipient.user.id, "8 days", "-1 days");

      const response = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(recipient.token));

      expect(response.status).toBe(200);
      expect(response.headers["ratelimit"]).toBeDefined();
      expect(response.body).toEqual({
        invitations: [
          {
            id: firstId,
            companyId: firstCompany.id,
            companyName: "Padaria Central",
            userId: recipient.user.id,
            status: "PENDING",
            invitedAt: expect.any(String),
            expiresAt: expect.any(String),
            joinedAt: null,
          },
          {
            id: secondId,
            companyId: secondCompany.id,
            companyName: "Loja da Esquina",
            userId: recipient.user.id,
            status: "PENDING",
            invitedAt: expect.any(String),
            expiresAt: expect.any(String),
            joinedAt: null,
          },
        ],
      });
      for (const invitation of response.body.invitations) {
        expect(Number.isNaN(Date.parse(invitation.invitedAt))).toBe(false);
        expect(Number.isNaN(Date.parse(invitation.expiresAt))).toBe(false);
        expect("expired" in invitation).toBe(false);
      }
    });

    it("returns an empty list when the user has no pending invitations", async () => {
      const { token } = await createSession();

      const response = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(token));

      expect(response.status).toBe(200);
      expect(response.body).toEqual({ invitations: [] });
    });

    it("requires an authenticated session", async () => {
      const missing = await request(app).get("/api/invitations");

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader("not-a-token"));

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
    });

    it("does not require or validate an Idempotency-Key header", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      await addPendingInvitation(company.id, recipient.user.id, "1 day", "6 days");

      const response = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(response.status).toBe(200);
      expect(response.body.invitations).toHaveLength(1);
      expect(response.body.invitations[0]).toMatchObject({
        companyId: company.id,
        companyName: "Padaria Central",
        status: "PENDING",
      });
    });
  });

  describe("POST /api/invitations/:id/accept", () => {
    it("accepts a pending invitation with 200, grants access and completes the membership", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const response = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(200);
      expect(response.body).toEqual({
        invitation: {
          id: invitationId,
          companyId: company.id,
          companyName: "Padaria Central",
          userId: recipient.user.id,
          status: "ACCEPTED",
          invitedAt: expect.any(String),
          expiresAt: null,
          joinedAt: expect.any(String),
        },
      });
      const { invitation } = response.body;
      expect(Number.isNaN(Date.parse(invitation.invitedAt))).toBe(false);
      expect(Number.isNaN(Date.parse(invitation.joinedAt))).toBe(false);
      expect(Date.parse(invitation.joinedAt)).toBeGreaterThanOrEqual(
        Date.parse(invitation.invitedAt),
      );
      expect("expired" in invitation).toBe(false);

      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
        expiresAt: null,
      });

      const companyAfter = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(recipient.token));
      expect(companyAfter.status).toBe(200);
      expect(companyAfter.body.company).toMatchObject({ id: company.id, role: "MEMBER" });

      const invitationsAfter = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(recipient.token));
      expect(invitationsAfter.status).toBe(200);
      expect(invitationsAfter.body).toEqual({ invitations: [] });

      const membersAfter = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token));
      expect(membersAfter.status).toBe(200);
      expect(membersAfter.body).toEqual({
        members: [
          {
            id: invitationId,
            companyId: company.id,
            userId: recipient.user.id,
            status: "ACCEPTED",
            invitedAt: expect.any(String),
            expiresAt: null,
            joinedAt: expect.any(String),
          },
        ],
      });
    });

    it("requires an authenticated session and keeps the invitation pending", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const missing = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader("not-a-token"))
        .set("Idempotency-Key", randomUUID());

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 400 for invalid invitation ids without consuming a valid Idempotency-Key", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );
      const key = randomUUID();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const response = await request(app)
          .post(`/api/invitations/${rawId}/accept`)
          .set("Cookie", cookieHeader(recipient.token))
          .set("Idempotency-Key", key);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
      }
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        status: "PENDING",
      });

      const response = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(response.status).toBe(200);
      expect(response.body.invitation.status).toBe("ACCEPTED");
    });

    it("requires a valid Idempotency-Key and keeps the invitation pending", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const missingKey = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token));

      expect(missingKey.status).toBe(400);
      expect(missingKey.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: "Idempotency-Key header is required and must be a valid UUID.",
      });

      const invalidKey = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(invalidKey.status).toBe(400);
      expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 404 for a missing invitation and for another user's invitation", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const otherUser = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const otherUsersAttempt = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(otherUser.token))
        .set("Idempotency-Key", randomUUID());

      expect(otherUsersAttempt.status).toBe(404);
      expect(otherUsersAttempt.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });

      const missing = await request(app)
        .post("/api/invitations/2147483647/accept")
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });

      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 409 when the invitation was already accepted and releases the key", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addAcceptedMember(company.id, recipient.user.id);
      const key = randomUUID();

      for (let attempt = 0; attempt < 2; attempt += 1) {
        const response = await request(app)
          .post(`/api/invitations/${invitationId}/accept`)
          .set("Cookie", cookieHeader(recipient.token))
          .set("Idempotency-Key", key);

        expect(response.status).toBe(409);
        expect(response.body).toEqual({
          code: "CONFLICT_ERROR",
          message: "Invitation is no longer pending.",
        });
      }

      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
      });
    });

    it("returns 409 for an expired invitation, deletes the row and releases the key", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "8 days",
        "-1 days",
      );
      const key = randomUUID();

      const expired = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(expired.status).toBe(409);
      expect(expired.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Invitation has expired.",
      });
      expect(await findMemberRow(company.id, recipient.user.id)).toBeNull();

      const retryWithSameKey = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(retryWithSameKey.status).toBe(404);
      expect(retryWithSameKey.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });

      const invitationsAfter = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(recipient.token));
      expect(invitationsAfter.status).toBe(200);
      expect(invitationsAfter.body).toEqual({ invitations: [] });
    });

    it("rejects a repeated accept with the same Idempotency-Key with 409 IDEMPOTENCY_KEY_REUSED", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );
      const key = randomUUID();

      const first = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(first.status).toBe(200);
      expect(first.body.invitation.status).toBe("ACCEPTED");

      const repeated = await request(app)
        .post(`/api/invitations/${invitationId}/accept`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(repeated.status).toBe(409);
      expect(repeated.body).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "A request with this Idempotency-Key was already used.",
      });
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
      });
    });
  });

  describe("POST /api/invitations/:id/decline", () => {
    it("declines a pending invitation with 204, deletes the row and denies access", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const response = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(204);
      expect(response.text).toBe("");
      expect(await findMemberRow(company.id, recipient.user.id)).toBeNull();

      const companyAfter = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(recipient.token));
      expect(companyAfter.status).toBe(404);
      expect(companyAfter.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Company not found.",
      });

      const invitationsAfter = await request(app)
        .get("/api/invitations")
        .set("Cookie", cookieHeader(recipient.token));
      expect(invitationsAfter.status).toBe(200);
      expect(invitationsAfter.body).toEqual({ invitations: [] });

      const membersAfter = await request(app)
        .get(`/api/companies/${company.id}/members`)
        .set("Cookie", cookieHeader(owner.token));
      expect(membersAfter.status).toBe(200);
      expect(membersAfter.body).toEqual({ members: [] });
    });

    it("requires an authenticated session and keeps the invitation pending", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const missing = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(401);
      expect(missing.body).toEqual({
        code: "UNAUTHORIZED_ERROR",
        message: "Invalid or expired session",
      });

      const invalid = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader("not-a-token"))
        .set("Idempotency-Key", randomUUID());

      expect(invalid.status).toBe(401);
      expect(invalid.body.code).toBe("UNAUTHORIZED_ERROR");
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 400 for invalid invitation ids without consuming a valid Idempotency-Key", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );
      const key = randomUUID();

      for (const rawId of ["abc", "0", "-1", "1.5", "2147483648"]) {
        const response = await request(app)
          .post(`/api/invitations/${rawId}/decline`)
          .set("Cookie", cookieHeader(recipient.token))
          .set("Idempotency-Key", key);

        expect(response.status).toBe(400);
        expect(response.body.code).toBe("BAD_REQUEST_ERROR");
      }
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        status: "PENDING",
      });

      const response = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(response.status).toBe(204);
      expect(await findMemberRow(company.id, recipient.user.id)).toBeNull();
    });

    it("requires a valid Idempotency-Key and keeps the invitation pending", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const missingKey = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token));

      expect(missingKey.status).toBe(400);
      expect(missingKey.body).toEqual({
        code: "BAD_REQUEST_ERROR",
        message: "Idempotency-Key header is required and must be a valid UUID.",
      });

      const invalidKey = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", "not-a-uuid");

      expect(invalidKey.status).toBe(400);
      expect(invalidKey.body.code).toBe("BAD_REQUEST_ERROR");
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 404 for a missing invitation and for another user's invitation", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const otherUser = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );

      const otherUsersAttempt = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(otherUser.token))
        .set("Idempotency-Key", randomUUID());

      expect(otherUsersAttempt.status).toBe(404);
      expect(otherUsersAttempt.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });

      const missing = await request(app)
        .post("/api/invitations/2147483647/decline")
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", randomUUID());

      expect(missing.status).toBe(404);
      expect(missing.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });

      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("returns 409 when the invitation was already accepted and keeps the membership", async () => {
      const owner = await createSession();
      const member = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addAcceptedMember(company.id, member.user.id);

      const response = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(member.token))
        .set("Idempotency-Key", randomUUID());

      expect(response.status).toBe(409);
      expect(response.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Invitation is no longer pending.",
      });
      expect(await findMemberRow(company.id, member.user.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
      });

      const companyAfter = await request(app)
        .get(`/api/companies/${company.id}`)
        .set("Cookie", cookieHeader(member.token));
      expect(companyAfter.status).toBe(200);
      expect(companyAfter.body.company.role).toBe("MEMBER");
    });

    it("returns 409 for an expired invitation, deletes the row and releases the key", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "8 days",
        "-1 days",
      );
      const key = randomUUID();

      const expired = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(expired.status).toBe(409);
      expect(expired.body).toEqual({
        code: "CONFLICT_ERROR",
        message: "Invitation has expired.",
      });
      expect(await findMemberRow(company.id, recipient.user.id)).toBeNull();

      const retryWithSameKey = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(retryWithSameKey.status).toBe(404);
      expect(retryWithSameKey.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });
    });

    it("releases the key after a failed decline and rejects a repeated key after success", async () => {
      const owner = await createSession();
      const recipient = await createSession();
      const company = await insertCompany({ ownerId: owner.user.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(
        company.id,
        recipient.user.id,
        "1 day",
        "6 days",
      );
      const key = randomUUID();

      const failed = await request(app)
        .post("/api/invitations/2147483647/decline")
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(failed.status).toBe(404);
      expect(failed.body).toEqual({
        code: "NOT_FOUND_ERROR",
        message: "Invitation not found.",
      });
      expect(await findMemberRow(company.id, recipient.user.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });

      const declined = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(declined.status).toBe(204);
      expect(await findMemberRow(company.id, recipient.user.id)).toBeNull();

      const repeated = await request(app)
        .post(`/api/invitations/${invitationId}/decline`)
        .set("Cookie", cookieHeader(recipient.token))
        .set("Idempotency-Key", key);

      expect(repeated.status).toBe(409);
      expect(repeated.body).toEqual({
        code: "IDEMPOTENCY_KEY_REUSED",
        message: "A request with this Idempotency-Key was already used.",
      });
    });
  });
});
