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

const prettyTarget = {
    target: "pino-pretty",
    level: "debug",
    options: {
        colorize: true,
        translateTime: "SYS:standard"
    }
};

const roolTarget = {
    target: "pino-roll",
    level: "info",
    options: {
        file: "./logs/app",
        size: "10m",
        frequency: "daily",
        limit: { count: 5 },
        mkdir: true,
    },
}

const transportTargets = { 
    targets: [
        ...(isDevelopment ? [prettyTarget] : []),
        roolTarget
    ]
};

export const logger = pino({
    level: currentLevel,
    // Only configure transports outside the test environment.
    ...(currentLevel !== "silent" && {
        transport: transportTargets
    }),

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
