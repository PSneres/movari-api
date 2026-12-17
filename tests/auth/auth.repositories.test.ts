import { randomUUID } from "node:crypto";

import { getPool } from "../../src/database/pool";
import {
  findUserByEmail,
  findUserById,
  insertUser,
} from "../../src/modules/auth/auth.repositories";

const createdEmails = new Set<string>();

function uniqueEmail(): string {
  const email = `auth-repo-${randomUUID()}@movari.test`;
  createdEmails.add(email);
  return email;
}

async function deleteCreatedUsers(): Promise<void> {
  if (createdEmails.size === 0) return;

  const pool = await getPool();
  await pool.query("DELETE FROM users WHERE email = ANY($1)", [[...createdEmails]]);
}

describe("auth repositories", () => {
  afterEach(async () => {
    await deleteCreatedUsers();
    createdEmails.clear();
  });

  afterAll(async () => {
    const pool = await getPool();
    await pool.end();
  });

  it("inserts a user and returns every public field plus credential fields", async () => {
    const email = uniqueEmail();
    const user = await insertUser("Ana Lima", email, "argon2-hash");

    expect(user.id).toEqual(expect.any(Number));
    expect(user.name).toBe("Ana Lima");
    expect(user.email).toBe(email);
    expect(user.maxCompanies).toBe(3);
    expect(user.emailVerifiedAt).toBeNull();
    expect(user.createdAt).toBeInstanceOf(Date);
    expect(user.passwordHash).toBe("argon2-hash");
    expect(user.passwordChangedAt).toBeInstanceOf(Date);
  });

  it("finds a user by email and by id", async () => {
    const email = uniqueEmail();
    const inserted = await insertUser("Ana Lima", email, "argon2-hash");

    const byEmail = await findUserByEmail(email);
    const byId = await findUserById(inserted.id);

    expect(byEmail).toEqual(inserted);
    expect(byId).toEqual(inserted);
  });

  it("returns null when the user does not exist", async () => {
    await expect(findUserByEmail(uniqueEmail())).resolves.toBeNull();
    await expect(findUserById(-1)).resolves.toBeNull();
  });

  it("lets the unique email violation propagate", async () => {
    const email = uniqueEmail();
    await insertUser("Ana Lima", email, "argon2-hash");

    const error = await insertUser("Ana Lima", email, "argon2-hash").catch((err: unknown) => err);

    expect(error).toMatchObject({ code: "23505" });
  });
});
