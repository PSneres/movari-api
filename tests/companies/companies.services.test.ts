import { randomUUID } from "node:crypto";

import { getPool } from "../../src/database/pool";
import { registerUser } from "../../src/modules/auth/auth.services";
import { createCompany, deleteCompany, fetchCompany, fetchCompanyMembers, inviteMember, kickMember, leaveCompany, updateCompany } from "../../src/modules/companies/companies.services";
import { findAllCompanies, findAllMembers } from "../../src/modules/companies/companies.repositories";

const createdUserIds: number[] = [];
let userSequence = 0;

async function createOwner() {
  userSequence += 1;
  const { user } = await registerUser({
    name: `Company Service Owner ${userSequence}`,
    email: `companies-service-${randomUUID()}@movari.test`,
    password: "correct-horse-battery",
  });
  createdUserIds.push(user.id);
  return user;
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

async function countCompanyMemberRows(companyId: number): Promise<number> {
  const pool = await getPool();
  const { rows } = await pool.query<{ count: number }>(
    "SELECT COUNT(*)::int AS count FROM company_members WHERE company_id = $1",
    [companyId],
  );
  return rows[0]?.count ?? 0;
}

async function addAcceptedMember(companyId: number, userId: number): Promise<void> {
  const pool = await getPool();
  await pool.query(
    `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
     VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
    [companyId, userId],
  );
}

async function addPendingInvitation(companyId: number, userId: number, expired = false): Promise<void> {
  const pool = await getPool();
  await pool.query(
    expired
      ? `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '8 days', clock_timestamp() - interval '1 day')`
      : `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
    [companyId, userId],
  );
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdUserIds.length === 0) return;
  const pool = await getPool();
  const { rows } = await pool.query<{ id: number }>(
    "SELECT id FROM companies WHERE owner_id = ANY($1::int[])",
    [createdUserIds],
  );
  const companyIds = rows.map((row) => row.id);

  if (companyIds.length > 0) {
    await pool.query("DELETE FROM stock_movement_items WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("UPDATE stock_movements SET original_movement_id = NULL WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("DELETE FROM stock_movements WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("DELETE FROM products WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("DELETE FROM categories WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("DELETE FROM company_members WHERE company_id = ANY($1::int[])", [companyIds]);
    await pool.query("DELETE FROM companies WHERE id = ANY($1::int[])", [companyIds]);
  }

  await pool.query("DELETE FROM users WHERE id = ANY($1::int[])", [createdUserIds]);
  createdUserIds.length = 0;
}

describe("company services", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  describe("createCompany", () => {
    it("creates and returns the persisted company owned by the given user", async () => {
      const owner = await createOwner();

      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      expect(company).toMatchObject({
        ownerId: owner.id,
        name: "Padaria Central",
        maxMembers: 10,
      });
      expect(typeof company.id).toBe("number");
      expect(company.createdAt).toBeInstanceOf(Date);
      expect(Number.isNaN(company.createdAt.getTime())).toBe(false);

      const pool = await getPool();
      const { rows } = await pool.query(
        `SELECT id, owner_id AS "ownerId", name, max_members AS "maxMembers"
         FROM companies WHERE id = $1`,
        [company.id],
      );

      expect(rows[0]).toEqual({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Central",
        maxMembers: 10,
      });
    });

    it("throws ConflictError when the owner reached maxCompanies and keeps the transaction rolled back", async () => {
      const owner = await createOwner();
      await setMaxCompanies(owner.id, 1);
      await createCompany({ ownerId: owner.id, name: "Primeira" });

      await expect(createCompany({ ownerId: owner.id, name: "Segunda" })).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Company limit reached.",
      });
      expect(await countCompanies(owner.id)).toBe(1);
    });

    it("throws NotFoundError when the owner does not exist", async () => {
      await expect(
        createCompany({ ownerId: 2_147_000_000, name: "Órfã" }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "User not found.",
      });
    });

    it("enforces maxCompanies when two creations run concurrently", async () => {
      const owner = await createOwner();
      await setMaxCompanies(owner.id, 1);

      const results = await Promise.allSettled([
        createCompany({ ownerId: owner.id, name: "Concorrente A" }),
        createCompany({ ownerId: owner.id, name: "Concorrente B" }),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter((result) => result.status === "rejected");

      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const rejection = rejected[0];
      if (rejection?.status === "rejected") {
        expect(rejection.reason).toMatchObject({
          code: "CONFLICT_ERROR",
          status: 409,
          message: "Company limit reached.",
        });
      }
      expect(await countCompanies(owner.id)).toBe(1);
    });
  });

  describe("deleteCompany", () => {
    it("deletes an owned company and resolves without a return value", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      const result = await deleteCompany({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Central",
      });

      expect(result).toBeUndefined();
      expect(await countCompanies(owner.id)).toBe(0);
    });

    it("throws NotFoundError for a company that does not exist", async () => {
      const owner = await createOwner();

      await expect(
        deleteCompany({
          id: 2_147_000_000,
          ownerId: owner.id,
          name: "Padaria Central",
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError when the user is not the owner and keeps the company", async () => {
      const owner = await createOwner();
      const otherUser = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        deleteCompany({
          id: company.id,
          ownerId: otherUser.id,
          name: "Padaria Central",
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });

      expect(await countCompanies(owner.id)).toBe(1);
    });

    it("throws ConflictError when the confirmation name does not match and keeps the company", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        deleteCompany({
          id: company.id,
          ownerId: owner.id,
          name: "Outra Padaria",
        }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Company name does not match.",
      });

      expect(await countCompanies(owner.id)).toBe(1);
    });

    it("removes the company and all company-owned records through the database cascades", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      const category = await pool.query<{ id: number }>(
        `INSERT INTO categories(company_id, name)
         VALUES ($1, $2)
         RETURNING id`,
        [company.id, "Bebidas"],
      );
      const product = await pool.query<{ id: number }>(
        `INSERT INTO products(company_id, category_id, name, current_stock, minimum_stock)
         VALUES ($1, $2, $3, $4, $5)
         RETURNING id`,
        [company.id, category.rows[0]?.id, "Suco", 5, 0],
      );

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, member.id],
      );

      const originalMovement = await pool.query<{ id: number }>(
        `INSERT INTO stock_movements(company_id, author_name)
         VALUES ($1, $2)
         RETURNING id`,
        [company.id, owner.name],
      );
      const reversal = await pool.query<{ id: number }>(
        `INSERT INTO stock_movements(company_id, author_name, original_movement_id)
         VALUES ($1, $2, $3)
         RETURNING id`,
        [company.id, member.name, originalMovement.rows[0]?.id],
      );

      await pool.query(
        `INSERT INTO stock_movement_items(
           company_id, stock_movement_id, product_id, product_name,
           operation, quantity, previous_stock, new_stock
         )
         VALUES ($1, $2, $3, $4, 'ENTRY', 5, 0, 5)`,
        [company.id, originalMovement.rows[0]?.id, product.rows[0]?.id, "Suco"],
      );
      await pool.query(
        `INSERT INTO stock_movement_items(
           company_id, stock_movement_id, product_id, product_name,
           operation, quantity, previous_stock, new_stock
         )
         VALUES ($1, $2, $3, $4, 'EXIT', 5, 5, 0)`,
        [company.id, reversal.rows[0]?.id, product.rows[0]?.id, "Suco"],
      );

      await deleteCompany({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Central",
      });

      const { rows } = await pool.query<{
        companies: number;
        members: number;
        categories: number;
        products: number;
        movements: number;
        items: number;
      }>(
        `SELECT
           (SELECT COUNT(*)::int FROM companies WHERE id = $1) AS companies,
           (SELECT COUNT(*)::int FROM company_members WHERE company_id = $1) AS members,
           (SELECT COUNT(*)::int FROM categories WHERE company_id = $1) AS categories,
           (SELECT COUNT(*)::int FROM products WHERE company_id = $1) AS products,
           (SELECT COUNT(*)::int FROM stock_movements WHERE company_id = $1) AS movements,
           (SELECT COUNT(*)::int FROM stock_movement_items WHERE company_id = $1) AS items`,
        [company.id],
      );

      expect(rows[0]).toEqual({
        companies: 0,
        members: 0,
        categories: 0,
        products: 0,
        movements: 0,
        items: 0,
      });
    });
  });

  describe("updateCompany", () => {
    it("updates the name of an owned company and returns the persisted company", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      const updated = await updateCompany({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Nova",
      });

      expect(updated).toMatchObject({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Nova",
        maxMembers: 10,
      });
      expect(updated.createdAt).toBeInstanceOf(Date);
      expect(Number.isNaN(updated.createdAt.getTime())).toBe(false);

      const pool = await getPool();
      const { rows } = await pool.query<{ name: string; ownerId: number }>(
        `SELECT name, owner_id AS "ownerId" FROM companies WHERE id = $1`,
        [company.id],
      );

      expect(rows[0]).toEqual({ name: "Padaria Nova", ownerId: owner.id });
    });

    it("throws NotFoundError for a company that does not exist", async () => {
      const owner = await createOwner();

      await expect(
        updateCompany({
          id: 2_147_000_000,
          ownerId: owner.id,
          name: "Padaria Nova",
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError when the user is not the owner and keeps the original name", async () => {
      const owner = await createOwner();
      const otherUser = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        updateCompany({
          id: company.id,
          ownerId: otherUser.id,
          name: "Padaria Nova",
        }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });

      const pool = await getPool();
      const { rows } = await pool.query<{ name: string }>(
        "SELECT name FROM companies WHERE id = $1",
        [company.id],
      );

      expect(rows[0]?.name).toBe("Padaria Central");
    });
  });

  describe("inviteMember", () => {
    const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;
    const TOLERANCE_MS = 10_000;

    it("creates a pending invitation that expires after seven days and returns the persisted member", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      const member = await inviteMember({
        ownerId: owner.id,
        companyId: company.id,
        userId: invited.id,
      });

      expect(member).toMatchObject({
        companyId: company.id,
        userId: invited.id,
        status: "PENDING",
        joinedAt: null,
      });
      expect(typeof member.id).toBe("number");
      expect(member.invitedAt).toBeInstanceOf(Date);
      expect(member.expiresAt).toBeInstanceOf(Date);
      if (!member.expiresAt) throw new Error("Expected an expiration date");
      const validFor = member.expiresAt.getTime() - member.invitedAt.getTime();
      expect(validFor).toBeGreaterThan(SEVEN_DAYS_MS - TOLERANCE_MS);
      expect(validFor).toBeLessThanOrEqual(SEVEN_DAYS_MS + TOLERANCE_MS);

      const pool = await getPool();
      const { rows } = await pool.query(
        `SELECT id, company_id AS "companyId", user_id AS "userId", status, joined_at AS "joinedAt"
         FROM company_members WHERE id = $1`,
        [member.id],
      );

      expect(rows[0]).toEqual({
        id: member.id,
        companyId: company.id,
        userId: invited.id,
        status: "PENDING",
        joinedAt: null,
      });
    });

    it("throws ConflictError when the owner tries to invite themselves", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: owner.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "The company owner cannot be added as a member.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });

    it("throws NotFoundError for a missing company or a requester who is not the owner", async () => {
      const owner = await createOwner();
      const otherUser = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, otherUser.id],
      );

      const attempts: Array<{ companyId: number; ownerId: number }> = [
        { companyId: 2_147_000_000, ownerId: owner.id },
        { companyId: company.id, ownerId: otherUser.id },
      ];

      for (const attempt of attempts) {
        await expect(
          inviteMember({ ownerId: attempt.ownerId, companyId: attempt.companyId, userId: invited.id }),
        ).rejects.toMatchObject({
          code: "NOT_FOUND_ERROR",
          status: 404,
          message: "Company not found.",
        });
      }

      expect(await countCompanyMemberRows(company.id)).toBe(1);
      const { rows } = await pool.query<{ count: number }>(
        "SELECT COUNT(*)::int AS count FROM company_members WHERE company_id = $1 AND user_id = $2",
        [company.id, invited.id],
      );
      expect(rows[0]).toEqual({ count: 0 });
    });

    it("throws NotFoundError when the invited user does not exist", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: 2_147_000_000 }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "User not found.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });

    it("throws ConflictError when the user is already an accepted member", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, invited.id],
      );

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: invited.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "User is already a member of this company.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(1);
    });

    it("throws ConflictError when an unexpired pending invitation already exists and keeps it unchanged", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      const pending = await pool.query<{ id: number; expiresAt: Date }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')
         RETURNING id, expires_at AS "expiresAt"`,
        [company.id, invited.id],
      );

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: invited.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "An invitation is already pending for this user.",
      });

      const { rows } = await pool.query<{ id: number; expiresAt: Date }>(
        `SELECT id, expires_at AS "expiresAt"
         FROM company_members WHERE company_id = $1 AND user_id = $2`,
        [company.id, invited.id],
      );

      expect(rows).toHaveLength(1);
      expect(rows[0]?.id).toBe(pending.rows[0]?.id);
      expect(rows[0]?.expiresAt.getTime()).toBe(pending.rows[0]?.expiresAt.getTime());
    });

    it("replaces an expired pending invitation with a new one even when maxMembers is reached", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 1);
      const pool = await getPool();

      const expired = await pool.query<{ id: number }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '8 days', clock_timestamp() - interval '1 day')
         RETURNING id`,
        [company.id, invited.id],
      );
      const oldId = expired.rows[0]?.id;

      const member = await inviteMember({
        ownerId: owner.id,
        companyId: company.id,
        userId: invited.id,
      });

      expect(member.id).not.toBe(oldId);
      expect(member.status).toBe("PENDING");
      expect(member.expiresAt).toBeInstanceOf(Date);
      if (!member.expiresAt) throw new Error("Expected an expiration date");
      expect(member.expiresAt.getTime()).toBeGreaterThan(Date.now());

      const { rows } = await pool.query<{ id: number }>(
        "SELECT id FROM company_members WHERE company_id = $1 AND user_id = $2",
        [company.id, invited.id],
      );
      expect(rows).toEqual([{ id: member.id }]);
    });

    it("counts accepted members and unexpired pending invitations toward maxMembers", async () => {
      const owner = await createOwner();
      const accepted = await createOwner();
      const pending = await createOwner();
      const blocked = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 2);
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, accepted.id],
      );
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [company.id, pending.id],
      );

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: blocked.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Members limit reached.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(2);
    });

    it("does not count an expired invitation toward maxMembers", async () => {
      const owner = await createOwner();
      const expiredUser = await createOwner();
      const invited = await createOwner();
      const blocked = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 1);
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '8 days', clock_timestamp() - interval '1 day')`,
        [company.id, expiredUser.id],
      );

      const member = await inviteMember({
        ownerId: owner.id,
        companyId: company.id,
        userId: invited.id,
      });
      expect(member.status).toBe("PENDING");

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: blocked.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Members limit reached.",
      });

      const { rows } = await pool.query<{ count: number }>(
        `SELECT COUNT(*)::int AS count FROM company_members
         WHERE company_id = $1 AND (status = 'ACCEPTED' OR expires_at > clock_timestamp())`,
        [company.id],
      );
      expect(rows[0]).toEqual({ count: 1 });
    });

    it("enforces maxMembers when two invitations are created concurrently", async () => {
      const owner = await createOwner();
      const first = await createOwner();
      const second = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 1);

      const results = await Promise.allSettled([
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: first.id }),
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: second.id }),
      ]);

      const fulfilled = results.filter((result) => result.status === "fulfilled");
      const rejected = results.filter((result) => result.status === "rejected");
      expect(fulfilled).toHaveLength(1);
      expect(rejected).toHaveLength(1);
      const rejection = rejected[0];
      if (rejection?.status === "rejected") {
        expect(rejection.reason).toMatchObject({
          code: "CONFLICT_ERROR",
          status: 409,
          message: "Members limit reached.",
        });
      }
      expect(await countCompanyMemberRows(company.id)).toBe(1);
    });
  });

  describe("findAllCompanies", () => {
    it("returns owned and accepted-member companies with their roles and excludes pending or expired invitations", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const outsider = await createOwner();
      const shared = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pendingCompany = await createCompany({ ownerId: owner.id, name: "Mercado Bairro" });
      const memberOwned = await createCompany({ ownerId: member.id, name: "Loja da Esquina" });
      const expiredCompany = await createCompany({ ownerId: outsider.id, name: "Sem Acesso" });
      await createCompany({ ownerId: outsider.id, name: "Outra Empresa" });
      const pool = await getPool();

      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [shared.id, member.id],
      );
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [pendingCompany.id, member.id],
      );
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '2 days', clock_timestamp() - interval '1 day')`,
        [expiredCompany.id, member.id],
      );

      const companies = await findAllCompanies(member.id);

      expect(companies.map(({ id, role }) => ({ id, role }))).toEqual([
        { id: shared.id, role: "MEMBER" },
        { id: memberOwned.id, role: "OWNER" },
      ]);
      expect(companies[0]).toMatchObject({
        id: shared.id,
        ownerId: owner.id,
        name: "Padaria Central",
        maxMembers: 10,
        role: "MEMBER",
      });
      expect(companies[0]?.createdAt).toBeInstanceOf(Date);
    });

    it("returns an empty list for a user without owned companies or memberships", async () => {
      const user = await createOwner();

      await expect(findAllCompanies(user.id)).resolves.toEqual([]);
    });
  });

  describe("fetchCompany", () => {
    it("returns an owned company with role OWNER", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      const result = await fetchCompany({ companyId: company.id, userId: owner.id });

      expect(result).toMatchObject({
        id: company.id,
        ownerId: owner.id,
        name: "Padaria Central",
        maxMembers: 10,
        role: "OWNER",
      });
      expect(result.createdAt).toBeInstanceOf(Date);
    });

    it("returns a company with role MEMBER for an accepted member", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())`,
        [company.id, member.id],
      );

      const result = await fetchCompany({ companyId: company.id, userId: member.id });

      expect(result).toMatchObject({ id: company.id, ownerId: owner.id, role: "MEMBER" });
    });

    it("throws NotFoundError for an unexpired pending invitation", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [company.id, invited.id],
      );

      await expect(
        fetchCompany({ companyId: company.id, userId: invited.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError for an expired pending invitation", async () => {
      const owner = await createOwner();
      const invited = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp() - interval '2 days', clock_timestamp() - interval '1 day')`,
        [company.id, invited.id],
      );

      await expect(
        fetchCompany({ companyId: company.id, userId: invited.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError for a company owned by another user without membership", async () => {
      const owner = await createOwner();
      const outsider = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        fetchCompany({ companyId: company.id, userId: outsider.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError when the company does not exist", async () => {
      const user = await createOwner();

      await expect(
        fetchCompany({ companyId: 2_147_483_647, userId: user.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });
  });

  describe("findAllMembers", () => {
    it("returns all invitations and accepted members for the company owner", async () => {
      const owner = await createOwner();
      const accepted = await createOwner();
      const pending = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      const acceptedRow = await pool.query<{ id: number }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
         VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())
         RETURNING id`,
        [company.id, accepted.id],
      );
      const pendingRow = await pool.query<{ id: number }>(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')
         RETURNING id`,
        [company.id, pending.id],
      );

      const members = await findAllMembers({ companyId: company.id, userId: owner.id });

      expect(members).toHaveLength(2);
      expect(members).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            id: acceptedRow.rows[0]?.id,
            companyId: company.id,
            userId: accepted.id,
            status: "ACCEPTED",
            expiresAt: null,
          }),
          expect.objectContaining({
            id: pendingRow.rows[0]?.id,
            companyId: company.id,
            userId: pending.id,
            status: "PENDING",
          }),
        ]),
      );
      for (const member of members) {
        expect(member.invitedAt).toBeInstanceOf(Date);
        expect(member.joinedAt === null || member.joinedAt instanceof Date).toBe(true);
        expect(member.expiresAt === null || member.expiresAt instanceof Date).toBe(true);
        expect("expired" in member).toBe(false);
      }
    });

    it("returns only accepted members for an accepted member", async () => {
      const owner = await createOwner();
      const requester = await createOwner();
      const otherAccepted = await createOwner();
      const pending = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();

      const acceptedIds: number[] = [];
      for (const userId of [requester.id, otherAccepted.id]) {
        const row = await pool.query<{ id: number }>(
          `INSERT INTO company_members(company_id, user_id, status, invited_at, joined_at)
           VALUES ($1, $2, 'ACCEPTED', clock_timestamp() - interval '1 day', clock_timestamp())
           RETURNING id`,
          [company.id, userId],
        );
        acceptedIds.push(row.rows[0]!.id);
      }
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [company.id, pending.id],
      );

      const members = await findAllMembers({ companyId: company.id, userId: requester.id });

      expect(members.map((member) => member.id).sort((a, b) => a - b)).toEqual(
        acceptedIds.sort((a, b) => a - b),
      );
      expect(members.every((member) => member.status === "ACCEPTED")).toBe(true);
      expect(members.some((member) => member.userId === pending.id)).toBe(false);
      expect(members.some((member) => member.userId === owner.id)).toBe(false);
    });

    it("returns an empty list for the owner when the company has no members or invitations", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        findAllMembers({ companyId: company.id, userId: owner.id }),
      ).resolves.toEqual([]);
    });
  });

  describe("fetchCompanyMembers", () => {
    it("returns an empty list for the owner of a company without members or invitations", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        fetchCompanyMembers({ companyId: company.id, userId: owner.id }),
      ).resolves.toEqual([]);
    });

    it("throws NotFoundError for an outsider, a pending invitee or a missing company", async () => {
      const owner = await createOwner();
      const pending = await createOwner();
      const outsider = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const pool = await getPool();
      await pool.query(
        `INSERT INTO company_members(company_id, user_id, status, invited_at, expires_at)
         VALUES ($1, $2, 'PENDING', clock_timestamp(), clock_timestamp() + interval '7 days')`,
        [company.id, pending.id],
      );

      for (const userId of [pending.id, outsider.id]) {
        await expect(
          fetchCompanyMembers({ companyId: company.id, userId }),
        ).rejects.toMatchObject({
          code: "NOT_FOUND_ERROR",
          status: 404,
          message: "Company not found.",
        });
      }

      await expect(
        fetchCompanyMembers({ companyId: 2_147_483_647, userId: owner.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });
  });

  describe("leaveCompany", () => {
    it("removes the accepted member and revokes access to the company", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const otherMember = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.id);
      await addAcceptedMember(company.id, otherMember.id);

      await expect(
        leaveCompany({ companyId: company.id, userId: member.id }),
      ).resolves.toBeUndefined();

      expect(await countCompanyMemberRows(company.id)).toBe(1);
      await expect(
        fetchCompany({ companyId: company.id, userId: member.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
      await expect(
        leaveCompany({ companyId: company.id, userId: member.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
      await expect(
        fetchCompany({ companyId: company.id, userId: otherMember.id }),
      ).resolves.toMatchObject({ id: company.id, role: "MEMBER" });
      await expect(
        fetchCompany({ companyId: company.id, userId: owner.id }),
      ).resolves.toMatchObject({ id: company.id, role: "OWNER" });
    });

    it("frees a member slot when an accepted member leaves", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const pending = await createOwner();
      const newcomer = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await setMaxMembers(company.id, 2);
      await addAcceptedMember(company.id, member.id);
      await addPendingInvitation(company.id, pending.id);

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: newcomer.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Members limit reached.",
      });

      await leaveCompany({ companyId: company.id, userId: member.id });

      await expect(
        inviteMember({ ownerId: owner.id, companyId: company.id, userId: newcomer.id }),
      ).resolves.toMatchObject({
        companyId: company.id,
        userId: newcomer.id,
        status: "PENDING",
      });
    });

    it("throws ConflictError when the owner tries to leave", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        leaveCompany({ companyId: company.id, userId: owner.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Company owner cannot leave their own company.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });

    it("throws NotFoundError for pending invitees, outsiders and missing companies without deleting invitations", async () => {
      const owner = await createOwner();
      const pending = await createOwner();
      const expiredPending = await createOwner();
      const outsider = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addPendingInvitation(company.id, pending.id);
      await addPendingInvitation(company.id, expiredPending.id, true);

      for (const userId of [pending.id, expiredPending.id, outsider.id]) {
        await expect(
          leaveCompany({ companyId: company.id, userId }),
        ).rejects.toMatchObject({
          code: "NOT_FOUND_ERROR",
          status: 404,
          message: "Company not found.",
        });
      }

      await expect(
        leaveCompany({ companyId: 2_147_483_647, userId: owner.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(2);
    });
  });

  describe("kickMember", () => {
    it("removes an accepted member and revokes access to the company", async () => {
      const owner = await createOwner();
      const member = await createOwner();
      const otherMember = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, member.id);
      await addAcceptedMember(company.id, otherMember.id);

      await expect(
        kickMember({ ownerId: owner.id, companyId: company.id, userId: member.id }),
      ).resolves.toBeUndefined();

      expect(await countCompanyMemberRows(company.id)).toBe(1);
      await expect(
        fetchCompany({ companyId: company.id, userId: member.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
      await expect(
        fetchCompany({ companyId: company.id, userId: otherMember.id }),
      ).resolves.toMatchObject({ id: company.id, role: "MEMBER" });
    });

    it("removes active and expired pending invitations", async () => {
      const owner = await createOwner();
      const pending = await createOwner();
      const expiredPending = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addPendingInvitation(company.id, pending.id);
      await addPendingInvitation(company.id, expiredPending.id, true);

      await expect(
        kickMember({ ownerId: owner.id, companyId: company.id, userId: pending.id }),
      ).resolves.toBeUndefined();
      await expect(
        kickMember({ ownerId: owner.id, companyId: company.id, userId: expiredPending.id }),
      ).resolves.toBeUndefined();

      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });

    it("throws ConflictError when the owner tries to remove themselves", async () => {
      const owner = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      await expect(
        kickMember({ ownerId: owner.id, companyId: company.id, userId: owner.id }),
      ).rejects.toMatchObject({
        code: "CONFLICT_ERROR",
        status: 409,
        message: "Company owner cannot be removed.",
      });
      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });

    it("throws ForbiddenError when an accepted member tries to remove a member or themselves", async () => {
      const owner = await createOwner();
      const requester = await createOwner();
      const target = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      await addAcceptedMember(company.id, requester.id);
      await addAcceptedMember(company.id, target.id);

      for (const userId of [target.id, requester.id]) {
        await expect(
          kickMember({ ownerId: requester.id, companyId: company.id, userId }),
        ).rejects.toMatchObject({
          code: "FORBIDDEN_ERROR",
          status: 403,
          message: "Only the company owner can remove members.",
        });
      }
      expect(await countCompanyMemberRows(company.id)).toBe(2);
    });

    it("throws NotFoundError for pending invitees, outsiders and members of other companies as requester", async () => {
      const owner = await createOwner();
      const pending = await createOwner();
      const outsider = await createOwner();
      const otherOwner = await createOwner();
      const otherMember = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });
      const otherCompany = await createCompany({ ownerId: otherOwner.id, name: "Loja da Esquina" });
      await addPendingInvitation(company.id, pending.id);
      await addAcceptedMember(otherCompany.id, otherMember.id);

      for (const requesterId of [pending.id, outsider.id, otherMember.id]) {
        await expect(
          kickMember({ ownerId: requesterId, companyId: company.id, userId: owner.id }),
        ).rejects.toMatchObject({
          code: "NOT_FOUND_ERROR",
          status: 404,
          message: "Company not found.",
        });
      }
      expect(await countCompanyMemberRows(company.id)).toBe(1);
    });

    it("throws NotFoundError when the company does not exist", async () => {
      const owner = await createOwner();
      const target = await createOwner();

      await expect(
        kickMember({ ownerId: owner.id, companyId: 2_147_483_647, userId: target.id }),
      ).rejects.toMatchObject({
        code: "NOT_FOUND_ERROR",
        status: 404,
        message: "Company not found.",
      });
    });

    it("throws NotFoundError when the target is not a member of the company", async () => {
      const owner = await createOwner();
      const nonMember = await createOwner();
      const company = await createCompany({ ownerId: owner.id, name: "Padaria Central" });

      for (const userId of [nonMember.id, 2_147_483_647]) {
        await expect(
          kickMember({ ownerId: owner.id, companyId: company.id, userId }),
        ).rejects.toMatchObject({
          code: "NOT_FOUND_ERROR",
          status: 404,
          message: "User not found.",
        });
      }
      expect(await countCompanyMemberRows(company.id)).toBe(0);
    });
  });
});
