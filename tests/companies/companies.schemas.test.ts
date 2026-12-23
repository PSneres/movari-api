import { companyParamsSchema, companySchema, memberSchema } from "../../src/modules/companies/companies.schemas";

describe("companyParamsSchema", () => {
  it("coerces a positive integer id from route params", () => {
    expect(companyParamsSchema.parse({ id: "42" })).toEqual({ id: 42 });
  });

  it.each(["0", "-1", "1.5", "abc", ""])("rejects the invalid id %s", (id) => {
    expect(companyParamsSchema.safeParse({ id }).success).toBe(false);
  });
});

describe("companySchema", () => {
  it.each([
    "Açaí & Cia",
    "Lojas 24h",
    "Pão de Açúcar",
    "C&A",
    "Nike, Inc.",
    "Ateliê D'Maria",
    "Café 24/7",
    "XPTO-01",
    "1000° Graus",
    "Marcos (Filial 2)",
    "Loja #1 @ Centro",
    "東京商店",
  ])("accepts the business name %s", (name) => {
    const result = companySchema.safeParse({ name });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ name });
    }
  });

  it("trims the name and strips unknown keys such as ownerId", () => {
    const result = companySchema.safeParse({ name: "  Padaria Central  ", ownerId: 99 });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data).toEqual({ name: "Padaria Central" });
    }
  });

  it("accepts names at the boundary lengths", () => {
    expect(companySchema.safeParse({ name: "a" }).success).toBe(true);
    expect(companySchema.safeParse({ name: "a".repeat(255) }).success).toBe(true);
  });

  it.each([
    ["missing name", {}],
    ["empty name", { name: "" }],
    ["whitespace-only name", { name: "   " }],
    ["name over 255 characters", { name: "a".repeat(256) }],
    ["name not a string", { name: 42 }],
    ["name with angle brackets", { name: "Loja <script>" }],
    ["name with semicolon", { name: "Loja;DROP" }],
    ["name with newline", { name: "Loja\nCia" }],
    ["name with tab", { name: "Loja\tCia" }],
    ["name with emoji", { name: "Café 😀" }],
  ])("rejects %s", (_label, payload) => {
    expect(companySchema.safeParse(payload).success).toBe(false);
  });
});

describe("memberSchema", () => {
  it("accepts a positive integer userId and strips unknown keys", () => {
    expect(memberSchema.parse({ userId: 7, companyId: 1, ownerId: 2 })).toEqual({ userId: 7 });
  });

  it.each([
    ["missing userId", {}],
    ["numeric string", { userId: "5" }],
    ["boolean", { userId: true }],
    ["array", { userId: [5] }],
    ["zero", { userId: 0 }],
    ["negative", { userId: -1 }],
    ["fraction", { userId: 1.5 }],
    ["null", { userId: null }],
    ["non-numeric string", { userId: "abc" }],
  ])("rejects %s", (_label, payload) => {
    expect(memberSchema.safeParse(payload).success).toBe(false);
  });
});
