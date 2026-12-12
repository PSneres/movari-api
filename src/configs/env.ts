import { EnvironmentVariableError } from "#errors/configuration-errors";
import * as z from "zod";

try {
  process.loadEnvFile();
} catch (err) {
  if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
}
const portSchema = z.coerce.number().int().min(1).max(65535);
const databaseUrlSchema = z.url().refine((value) => value.startsWith("postgres://") || value.startsWith("postgresql://"));

export function getPort(): number {
    const envPort = process.env.PORT;

    if (!envPort) return 3000;

    const result = portSchema.safeParse(envPort);

    if (!result.success) {
        throw new EnvironmentVariableError("Invalid PORT environment variable.");
    }

    return result.data;
}

export function getDatabaseUrl(): string {
    const envDatabaseUrl = process.env.DATABASE_URL;

    const result = databaseUrlSchema.safeParse(envDatabaseUrl);

    if (!result.success) {
        throw new EnvironmentVariableError("Invalid DATABASE_URL environment variable.");
    }

    return result.data;
}