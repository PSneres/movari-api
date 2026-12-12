import * as z from "zod";

process.loadEnvFile();

const portSchema = z.coerce.number().int().min(1).max(65535);

export function getPORT(): number {
    const envPort = process.env.PORT;

    if (!envPort) return 3000;

    const result = portSchema.safeParse(envPort);

    if (!result.success) {
        throw new Error("Invalid PORT environment variable.");
    }

    return result.data;
}