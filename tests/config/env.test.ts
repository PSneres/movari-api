import { getAppEnvironment, getDatabaseUrl, getPort } from "../../src/configs/env";
import { EnvironmentVariableError } from "../../src/errors/configuration-errors";

const ENV_KEYS = ["PORT", "DATABASE_URL", "APP_ENV"] as const;
const originalEnv = new Map<string, string | undefined>();

beforeAll(() => {
  for (const key of ENV_KEYS) {
    originalEnv.set(key, process.env[key]);
  }
});

afterEach(() => {
  for (const key of ENV_KEYS) {
    const value = originalEnv.get(key);

    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }
});

describe("getPort", () => {
  it("defaults to 3000 when PORT is absent", () => {
    delete process.env.PORT;

    expect(getPort()).toBe(3000);
  });

  it("treats an empty PORT as absent", () => {
    process.env.PORT = "";

    expect(getPort()).toBe(3000);
  });

  it.each(["1", "8080", "65535"])("accepts the valid PORT %s", (value) => {
    process.env.PORT = value;

    expect(getPort()).toBe(Number(value));
  });

  it.each(["0", "-1", "65536", "3000.5", "abc"])("rejects the invalid PORT %s", (value) => {
    process.env.PORT = value;

    expect(() => getPort()).toThrow(EnvironmentVariableError);
  });
});

describe("getDatabaseUrl", () => {
  it.each([
    "postgres://user:password@localhost:5432/movari",
    "postgresql://user:password@localhost:5432/movari",
  ])("returns the valid URL %s", (value) => {
    process.env.DATABASE_URL = value;

    expect(getDatabaseUrl()).toBe(value);
  });

  it("rejects a missing DATABASE_URL", () => {
    delete process.env.DATABASE_URL;

    expect(() => getDatabaseUrl()).toThrow(EnvironmentVariableError);
  });

  it.each([
    "",
    "not a url",
    "http://localhost:5432/movari",
    "mysql://user:password@localhost:3306/movari",
  ])("rejects the invalid URL %s", (value) => {
    process.env.DATABASE_URL = value;

    expect(() => getDatabaseUrl()).toThrow(EnvironmentVariableError);
  });
});

describe("getAppEnvironment", () => {
  it("defaults to production when APP_ENV is absent", () => {
    delete process.env.APP_ENV;

    expect(getAppEnvironment()).toBe("production");
  });

  it.each([
    ["DEVELOPMENT", "development"],
    ["test", "test"],
    ["Production", "production"],
  ])("normalizes %s to %s", (value, expected) => {
    process.env.APP_ENV = value;

    expect(getAppEnvironment()).toBe(expected);
  });

  it.each(["staging", "dev", "prod"])("rejects the invalid APP_ENV %s", (value) => {
    process.env.APP_ENV = value;

    expect(() => getAppEnvironment()).toThrow(EnvironmentVariableError);
  });
});
