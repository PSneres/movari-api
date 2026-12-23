import { randomUUID } from "node:crypto";

import { getPool } from "../../src/database/pool";
import { withTransaction } from "../../src/database/transactions";
import { registerUser } from "../../src/modules/auth/auth.services";
import { insertCompany } from "../../src/modules/companies/companies.repositories";
import {
  findAllInvitations,
  findInvitationById,
  updateInvitationById,
} from "../../src/modules/invitations/invitations.repositories";

const createdUserIds: number[] = [];
let userSequence = 0;

async function createUser() {
  userSequence += 1;
  const { user } = await registerUser({
    name: `Invitation Repository User ${userSequence}`,
    email: `invitations-repository-${randomUUID()}@movari.test`,
    password: "correct-horse-battery",
  });
  createdUserIds.push(user.id);
  return user;
}

async function addAcceptedMember(companyId: number, userId: number): Promise<void> {
  const pool = await getPool();
  await pool.query(
    `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
     VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
    [companyId, userId],
  );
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

async function deleteCreatedUsers(): Promise<void> {
  if (createdUserIds.length === 0) return;
  const pool = await getPool();
  await pool.query("DELETE FROM companies WHERE owner_id = ANY($1::int[])", [createdUserIds]);
  await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [createdUserIds]);
  createdUserIds.length = 0;
}

describe("invitation repositories", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("findAllInvitations", () => {
    it("returns only the user's pending, unexpired invitations with the company name", async () => {
      const recipient = await createUser();
      const otherUser = await createUser();
      const owner = await createUser();
      const firstCompany = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const secondCompany = await insertCompany({ ownerId: owner.id, name: "Loja da Esquina" });
      const acceptedCompany = await insertCompany({ ownerId: owner.id, name: "Mercado Bom" });
      const otherUsersCompany = await insertCompany({ ownerId: owner.id, name: "Outra Empresa" });
      const expiredCompany = await insertCompany({ ownerId: owner.id, name: "Convite Expirado" });

      const firstId = await addPendingInvitation(firstCompany.id, recipient.id, "2 days", "5 days");
      const secondId = await addPendingInvitation(secondCompany.id, recipient.id, "1 day", "6 days");
      await addAcceptedMember(acceptedCompany.id, recipient.id);
      await addPendingInvitation(otherUsersCompany.id, otherUser.id, "1 day", "6 days");
      await addPendingInvitation(expiredCompany.id, recipient.id, "8 days", "-1 days");

      const invitations = await findAllInvitations(recipient.id);

      expect(invitations).toHaveLength(2);
      expect(invitations.map((invitation) => invitation.id)).toEqual([firstId, secondId]);
      expect(invitations).toEqual([
        expect.objectContaining({
          id: firstId,
          companyId: firstCompany.id,
          companyName: "Padaria Central",
          userId: recipient.id,
          status: "PENDING",
          joinedAt: null,
        }),
        expect.objectContaining({
          id: secondId,
          companyId: secondCompany.id,
          companyName: "Loja da Esquina",
          userId: recipient.id,
          status: "PENDING",
          joinedAt: null,
        }),
      ]);
      for (const invitation of invitations) {
        expect(invitation.invitedAt).toBeInstanceOf(Date);
        expect(invitation.expiresAt).toBeInstanceOf(Date);
        expect(Number.isNaN(invitation.invitedAt.getTime())).toBe(false);
        expect(Number.isNaN(invitation.expiresAt!.getTime())).toBe(false);
        expect("expired" in invitation).toBe(false);
      }
    });

    it("orders invitations with the same invitedAt by id ascending", async () => {
      const recipient = await createUser();
      const owner = await createUser();
      const firstCompany = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const secondCompany = await insertCompany({ ownerId: owner.id, name: "Loja da Esquina" });
      const pool = await getPool();

      const { rows } = await pool.query<{ id: number; companyId: number }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES
            ($1, $3, 'PENDING', now() - interval '2 days', now() + interval '5 days'),
            ($2, $3, 'PENDING', now() - interval '2 days', now() + interval '5 days')
         RETURNING id, company_id AS "companyId"`,
        [firstCompany.id, secondCompany.id, recipient.id],
      );

      const expected = [...rows].sort((a, b) => a.id - b.id);
      const invitations = await findAllInvitations(recipient.id);

      expect(invitations.map((invitation) => invitation.id)).toEqual(
        expected.map((row) => row.id),
      );
      expect(invitations.map((invitation) => invitation.companyId)).toEqual(
        expected.map((row) => row.companyId),
      );
    });

    it("returns an empty list when the user has no pending invitations", async () => {
      const recipient = await createUser();
      const owner = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, recipient.id);

      await expect(findAllInvitations(recipient.id)).resolves.toEqual([]);
    });
  });

  describe("findInvitationById", () => {
    it("returns the invitation with the company name and expiration flag", async () => {
      const owner = await createUser();
      const activeUser = await createUser();
      const expiredUser = await createUser();
      const acceptedUser = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const activeId = await addPendingInvitation(company.id, activeUser.id, "1 day", "6 days");
      const expiredId = await addPendingInvitation(company.id, expiredUser.id, "8 days", "-1 days");
      await addAcceptedMember(company.id, acceptedUser.id);

      const active = await findInvitationById(activeId);
      expect(active).toEqual(
        expect.objectContaining({
          id: activeId,
          companyId: company.id,
          companyName: "Padaria Central",
          userId: activeUser.id,
          status: "PENDING",
          joinedAt: null,
          expired: false,
        }),
      );
      expect(active?.invitedAt).toBeInstanceOf(Date);
      expect(active?.expiresAt).toBeInstanceOf(Date);

      const expired = await findInvitationById(expiredId);
      expect(expired).toEqual(
        expect.objectContaining({
          id: expiredId,
          userId: expiredUser.id,
          status: "PENDING",
          expired: true,
        }),
      );

      const pool = await getPool();
      const { rows } = await pool.query<{ id: number }>(
        "SELECT id FROM company_members WHERE company_id = $1 AND user_id = $2",
        [company.id, acceptedUser.id],
      );
      const acceptedId = rows[0]?.id;
      if (acceptedId === undefined) throw new Error("Accepted member row was not found.");

      const accepted = await findInvitationById(acceptedId);
      expect(accepted).toEqual(
        expect.objectContaining({
          id: acceptedId,
          userId: acceptedUser.id,
          status: "ACCEPTED",
          expiresAt: null,
          expired: false,
        }),
      );
      expect(accepted?.joinedAt).toBeInstanceOf(Date);
    });

    it("returns null when the invitation does not exist", async () => {
      await expect(findInvitationById(2_147_483_647)).resolves.toBeNull();
    });

    it("locks the invitation row inside a transaction when forUpdate is true", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id, "1 day", "6 days");

      const locked = await withTransaction((client) =>
        findInvitationById(invitationId, { client, forUpdate: true }),
      );

      expect(locked).toEqual(
        expect.objectContaining({
          id: invitationId,
          companyId: company.id,
          companyName: "Padaria Central",
          userId: recipient.id,
          status: "PENDING",
          expired: false,
        }),
      );
    });
  });

  describe("updateInvitationById", () => {
    it("accepts only the target invitation with joined_at and no expiration", async () => {
      const owner = await createUser();
      const recipient = await createUser();
      const otherRecipient = await createUser();
      const company = await insertCompany({ ownerId: owner.id, name: "Padaria Central" });
      const invitationId = await addPendingInvitation(company.id, recipient.id, "1 day", "6 days");
      const otherInvitationId = await addPendingInvitation(company.id, otherRecipient.id, "1 day", "6 days");

      const accepted = await withTransaction((client) =>
        updateInvitationById({ invitationId }, { client }),
      );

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

      const pool = await getPool();
      const { rows } = await pool.query<{
        id: number;
        status: string;
        expiresAt: Date | null;
        joinedAt: Date | null;
      }>(
        `SELECT id, status, expires_at AS "expiresAt", joined_at AS "joinedAt"
         FROM company_members WHERE id = ANY($1::int[]) ORDER BY id`,
        [[invitationId, otherInvitationId]],
      );
      const updatedRow = rows.find((row) => row.id === invitationId);
      const untouchedRow = rows.find((row) => row.id === otherInvitationId);
      expect(updatedRow).toMatchObject({ status: "ACCEPTED", expiresAt: null });
      expect(updatedRow?.joinedAt).toBeInstanceOf(Date);
      expect(untouchedRow?.status).toBe("PENDING");
      expect(untouchedRow?.expiresAt).toBeInstanceOf(Date);
      expect(untouchedRow?.joinedAt).toBeNull();
    });

    it("requires a transaction client", async () => {
      await expect(updateInvitationById({ invitationId: 1 })).rejects.toMatchObject({
        code: "DATABASE_ERROR",
        message: "Invitation update requires a transaction client.",
      });
    });

    it("throws a DatabaseError when the invitation does not exist", async () => {
      await expect(
        withTransaction((client) => updateInvitationById({ invitationId: 2_147_483_647 }, { client })),
      ).rejects.toMatchObject({
        code: "DATABASE_ERROR",
        message: "Invitation update returned no data",
      });
    });
  });
});
