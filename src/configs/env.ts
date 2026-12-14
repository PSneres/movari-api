import { EnvironmentVariableError } from "#errors/configuration-errors";
import * as z from "zod";
import type { AppEnvironment } from "#types/AppEnvironment";

const APP_ENV_DEFAULT: AppEnvironment = "production";
const DEFAULT_PORT = 3000;

const portSchema = z.coerce.number().int().min(1).max(65535);
const databaseUrlSchema = z.url({ protocol: /^postgres(ql)?$/ });
const appEnvSchema = z.string().toLowerCase().pipe(z.enum(["production", "development", "test"]));

try {
    process.loadEnvFile();
} catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
        throw err;
    }
}

export function getPort(): number {
    const envPort = process.env.PORT;

    if (!envPort) return DEFAULT_PORT;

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

export function getAppEnvironment(): AppEnvironment {
    const appEnv = process.env.APP_ENV;

    if (!appEnv) return APP_ENV_DEFAULT;

    const result = appEnvSchema.safeParse(appEnv);

    if (!result.success) {
        throw new EnvironmentVariableError("Invalid APP_ENV. Accepted values: development, production, test.");
    }

    return result.data;
}