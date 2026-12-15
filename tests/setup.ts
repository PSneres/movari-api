import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { parseEnv } from "node:util";

const envPath = resolve(__dirname, "..", ".env");

if (existsSync(envPath)) {
  const parsed = parseEnv(readFileSync(envPath, "utf8"));

  for (const [key, value] of Object.entries(parsed)) {
    if (value !== undefined && process.env[key] === undefined) {
      process.env[key] = value;
    }
  }
}

process.env.APP_ENV = "test";
