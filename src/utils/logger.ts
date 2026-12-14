
import { getAppEnvironment } from "#env";
import type { AppEnvironment } from "#types/AppEnvironment";
import pino from "pino";

const appEnv = getAppEnvironment();

const levels: Record<AppEnvironment, string> = {
    development: "debug",
    production: "info",
    test: "silent"
}
const currentLevel = levels[appEnv]
const isDevelopment = appEnv === "development";

export const logger = pino({
    level: currentLevel,

    transport: {
        // If it’s development, define 2 targets, otherwise, define only one.
        targets: [
            ...(isDevelopment ? [{
                target: "pino-pretty",
                level: "debug",
                options: {
                    colorize: true,
                    translateTime: "SYS:standard"
                }
            }] : []),

            {
                target: "pino/file",
                level: isDevelopment ? "debug" : "info",
                options: {
                    destination: "./logs/app.log",
                    mkdir: true
                }
            }
        ]
    },

    serializers: {
        err: pino.stdSerializers.err
    },

    base: {
        service: "movari-api",
        environment: appEnv
    },

    redact: {
        paths: [
            "req.headers.authorization",
            "req.headers.cookie",
            "*.password",
            "*.token",
            "*.secret",
            "*.apiKey",
            "password",
            "token",
            "secret",
            "apiKey"
        ],
        censor: "[REDACTED]"
    }
});
