import { randomUUID } from "node:crypto";

import { getPool } from "../../src/database/pool";
import { registerUser } from "../../src/modules/auth/auth.services";
import { insertCompany } from "../../src/modules/companies/companies.repositories";
import { fetchCompany, inviteMember } from "../../src/modules/companies/companies.services";
import { findAllInvitations } from "../../src/modules/invitations/invitations.repositories";
import {
  acceptInvite,
  declineInvite,
  findValidInvitation,
} from "../../src/modules/invitations/invitations.services";

const createdUserIds: number[] = [];
let userSequence = 0;

async function createUser() {
  userSequence += 1;
  const { user } = await registerUser({
    name: `Invitation Service User ${userSequence}`,
    email: `invitations-service-${randomUUID()}@movari.test`,
    password: "correct-horse-battery",
  });
  createdUserIds.push(user.id);
  return user;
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
  invitedAgo = "1 day",
  expiresIn = "6 days",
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
    status: "PENDING" | "ACCEPTED";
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

describe("invitation services", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("findValidInvitation", () => {
    it("returns an active pending invitation belonging to the user", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      const invitation = await findValidInvitation({ userId: recipient.id, invitationId });

      expect(invitation).toEqual(
        expect.objectContaining({
          id: invitationId,
          companyId: company.id,
          companyName: "Padaria Central",
          userId: recipient.id,
          status: "PENDING",
          expiresAt: expect.any(Date),
          joinedAt: null,
          expired: false,
        }),
      );
    });

    it("returns an expired pending invitation flagged as expired", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id, "8 days", "-1 days");

      const invitation = await findValidInvitation({ userId: recipient.id, invitationId });

      expect(invitation).toEqual(
        expect.objectContaining({
          id: invitationId,
          userId: recipient.id,
          status: "PENDING",
          expired: true,
        }),
      );
    });

    it("throws NotFoundError for a missing invitation or another user's invitation", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const otherUser = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      await expect(
        findValidInvitation({ userId: recipient.id, invitationId: 2_147_483_647 }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });

      await expect(
        findValidInvitation({ userId: otherUser.id, invitationId }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });
      expect(await findMemberRow(company.id, recipient.id)).toMatchObject({ status: "PENDING" });
    });

    it("throws ConflictError when the invitation is already accepted", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addAcceptedMember(company.id, recipient.id);

      await expect(
        findValidInvitation({ userId: recipient.id, invitationId }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Invitation is no longer pending.",
      });
    });
  });

  describe("acceptInvite", () => {
    it("accepts a pending invitation, grants access and removes it from pending invitations", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      const accepted = await acceptInvite({ userId: recipient.id, invitationId });

      expect(accepted).toEqual(
        expect.objectContaining({
          id: invitationId,
          companyId: company.id,
          companyName: "Padaria Central",
          userId: recipient.id,
          status: "ACCEPTED",
          expiresAt: null,
        }),
      );
      expect(accepted.joinedAt).toBeInstanceOf(Date);
      expect(accepted.joinedAt!.getTime()).toBeGreaterThanOrEqual(accepted.invitedAt.getTime());

      expect(await findMemberRow(company.id, recipient.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
        expiresAt: null,
      });
      await expect(
        fetchCompany({ companyId: company.id, userId: recipient.id }),
      ).resolves.toMatchObject({ id: company.id, role: "MEMBER" });
      await expect(findAllInvitations(recipient.id)).resolves.toEqual([]);
    });

    it("accepts a pending invitation that reserves the last member slot and keeps the limit enforced", async () => {
      const owner = await createUser();
      const member = await createUser();
      const recipient = await createUser();
      const newcomer = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query("UPDATE companies SET max_members = 2 WHERE id = $1", [company.id]);
      await addAcceptedMember(company.id, member.id);
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      const accepted = await acceptInvite({ userId: recipient.id, invitationId });
      expect(accepted.status).toBe("ACCEPTED");

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: newcomer.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Members limit reached.",
      });
    });

    it("throws ConflictError when the invitation was already accepted", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addAcceptedMember(company.id, recipient.id);
      const before = await findMemberRow(company.id, recipient.id);

      await expect(
        acceptInvite({ userId: recipient.id, invitationId }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Invitation is no longer pending.",
      });

      const after = await findMemberRow(company.id, recipient.id);
      expect(after).toEqual(before);
    });

    it("rejects an expired invitation with 409 and deletes the expired row", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id, "8 days", "-1 days");

      await expect(
        acceptInvite({ userId: recipient.id, invitationId }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Invitation has expired.",
      });

      expect(await findMemberRow(company.id, recipient.id)).toBeNull();
      await expect(
        fetchCompany({ companyId: company.id, userId: recipient.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError for a missing invitation or another user's invitation without touching rows", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const otherUser = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      await expect(
        acceptInvite({ userId: recipient.id, invitationId: 2_147_483_647 }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });

      await expect(
        acceptInvite({ userId: otherUser.id, invitationId }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });

      expect(await findMemberRow(company.id, recipient.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("lets only one of two concurrent accepts succeed", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      const results = await Promise.allSettled([
        acceptInvite({ userId: recipient.id, invitationId }),
        acceptInvite({ userId: recipient.id, invitationId }),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter((result) => result.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(rejected[0]).toMatchObject({
        reason: expect.objectContaining({
          code: "CONFLICT_ERROR",
          status: 409,
          message: "Invitation is no longer pending.",
        }),
      });
      expect(await findMemberRow(company.id, recipient.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
        expiresAt: null,
      });
    });
  });

  describe("declineInvite", () => {
    it("deletes the pending invitation and denies access to the company", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      await expect(
        declineInvite({ userId: recipient.id, invitationId }),
      ).resolves.toBeUndefined();

      expect(await findMemberRow(company.id, recipient.id)).toBeNull();
      await expect(
        fetchCompany({ companyId: company.id, userId: recipient.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
      await expect(findAllInvitations(recipient.id)).resolves.toEqual([]);
    });

    it("frees a member slot when the invitation is declined", async () => {
      const owner = await createUser();
      const member = await createUser();
      const recipient = await createUser();
      const newcomer = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query("UPDATE companies SET max_members = 2 WHERE id = $1", [company.id]);
      await addAcceptedMember(company.id, member.id);
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: newcomer.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Members limit reached.",
      });

      await declineInvite({ userId: recipient.id, invitationId });

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: newcomer.id }),
      ).resolves.toMatchObject({
        companyId: company.id,
        userId: newcomer.id,
        status: "PENDING",
      });
    });

    it("rejects an expired invitation with 409 and deletes the expired row", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id, "8 days", "-1 days");

      await expect(
        declineInvite({ userId: recipient.id, invitationId }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Invitation has expired.",
      });

      expect(await findMemberRow(company.id, recipient.id)).toBeNull();
    });

    it("does not remove an already accepted membership", async () => {
      const owner = await createUser();
      const member = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addAcceptedMember(company.id, member.id);

      await expect(
        declineInvite({ userId: member.id, invitationId }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Invitation is no longer pending.",
      });

      expect(await findMemberRow(company.id, member.id)).toMatchObject({
        id: invitationId,
        status: "ACCEPTED",
      });
      await expect(
        fetchCompany({ companyId: company.id, userId: member.id }),
      ).resolves.toMatchObject({ id: company.id, role: "MEMBER" });
    });

    it("throws NotFoundError for a missing invitation or another user's invitation without deleting rows", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const otherUser = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      await expect(
        declineInvite({ userId: recipient.id, invitationId: 2_147_483_647 }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });

      await expect(
        declineInvite({ userId: otherUser.id, invitationId }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Invitation not found.",
      });

      expect(await findMemberRow(company.id, recipient.id)).toMatchObject({
        id: invitationId,
        status: "PENDING",
      });
    });

    it("keeps a consistent state when accept and decline run concurrently", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id);

      const results = await Promise.allSettled([
        acceptInvite({ userId: recipient.id, invitationId }),
        declineInvite({ userId: recipient.id, invitationId }),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter(
        (result): result is PromiseRejectedResult => result.status === "rejected",
      );
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      expect(["CONFLICT_ERROR", "NOT_FOUND_ERROR"]).toContain(
        (rejected[0]!.reason as { code?: string }).code,
      );

      const row = await findMemberRow(company.id, recipient.id);
      if (results[0].status === "fulfilled") {
        expect(row).toMatchObject({ id: invitationId, status: "ACCEPTED", expiresAt: null });
      } else {
        expect(row).toBeNull();
      }
    });
  });
});
