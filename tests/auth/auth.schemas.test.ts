import { loginSchema, registerSchema } from "../../src/modules/auth/auth.schemas";

describe("registerSchema", () => {
  const validPayload = {
    name: "Ana Lima",
    email: "ana@movari.com",
    password: "correct-horse",
  };

  it("accepts a valid payload", () => {
    const result = registerSchema.safeParse(validPayload);

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(validPayload);
    }
  });

  it("trims the name and normalizes the email", () => {
    const result = registerSchema.safeParse({
      name: "  Ana Lima  ",
      email: "Ana@Movari.com",
      password: "correct-horse",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.name).toBe("Ana Lima");
      expect(result.data.email).toBe("ana@movari.com");
    }
  });

  it("normalizes an email surrounded by whitespace", () => {
    const result = registerSchema.safeParse({
      ...validPayload,
      email: "  Ana@Movari.com  ",
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.email).toBe("ana@movari.com");
    }
  });

  it("strips unknown keys", () => {
    const result = registerSchema.safeParse({ ...validPayload, role: "admin" });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual(validPayload);
    }
  });

  it.each([
    ["missing name", { ...validPayload, name: undefined }],
    ["empty name", { ...validPayload, name: "" }],
    ["whitespace-only name", { ...validPayload, name: "   " }],
    ["name over 255 characters", { ...validPayload, name: "a".repeat(256) }],
    ["invalid email", { ...validPayload, email: "not-an-email" }],
    ["email missing", { ...validPayload, email: undefined }],
    ["email over 255 characters", { ...validPayload, email: `${"a".repeat(250)}@x.com` }],
    ["password under 8 characters", { ...validPayload, password: "1234567" }],
    ["password over 72 characters", { ...validPayload, password: "a".repeat(73) }],
    ["password missing", { ...validPayload, password: undefined }],
    ["password not a string", { ...validPayload, password: 12345678 }],
  ])("rejects %s", (_label, payload) => {
    expect(registerSchema.safeParse(payload).success).toBe(false);
  });

  it("accepts names and passwords at the boundary lengths", () => {
    expect(
      registerSchema.safeParse({ ...validPayload, name: "a".repeat(255), password: "a".repeat(72) }).success,
    ).toBe(true);
    expect(registerSchema.safeParse({ ...validPayload, password: "a".repeat(8) }).success).toBe(true);
  });
});

describe("loginSchema", () => {
  it("accepts a valid payload and normalizes the email", () => {
    const result = loginSchema.safeParse({ email: "  Ana@Movari.com  ", password: "x" });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ email: "ana@movari.com", password: "x" });
    }
  });

  it("does not enforce the password policy on login", () => {
    expect(loginSchema.safeParse({ email: "ana@movari.com", password: "short" }).success).toBe(true);
    expect(loginSchema.safeParse({ email: "ana@movari.com", password: "a".repeat(72) }).success).toBe(true);
  });

  it.each([
    ["empty password", { email: "ana@movari.com", password: "" }],
    ["password over 72 characters", { email: "ana@movari.com", password: "a".repeat(73) }],
    ["missing password", { email: "ana@movari.com" }],
    ["invalid email", { email: "not-an-email", password: "x" }],
    ["missing email", { password: "x" }],
  ])("rejects %s", (_label, payload) => {
    expect(loginSchema.safeParse(payload).success).toBe(false);
  });
});
