import express from "express";
import request from "supertest";

import errorHandler from "../../src/middlewares/error-handler.middleware";
import authenticatedRateLimiter from "../../src/middlewares/authenticated-rate-limit.middleware";

function buildApp(userId: number) {
  const app = express();
  app.use((_req, res, next) => {
    res.locals.user = { id: userId };
    next();
  });
  app.get("/limited", authenticatedRateLimiter, (_req, res) => {
    res.status(200).json({ ok: true });
  });
  app.use(errorHandler);
  return app;
}

describe("authenticatedRateLimiter", () => {
  it("allows 120 requests per minute per user and returns 429 in the error shape after that", async () => {
    const app = buildApp(1);

    for (let i = 0; i < 120; i += 1) {
      const response = await request(app).get("/limited");
      expect(response.status).toBe(200);
    }

    const blocked = await request(app).get("/limited");

    expect(blocked.status).toBe(429);
    expect(blocked.body).toEqual({
      code: "TOO_MANY_REQUESTS_ERROR",
      message: "Too many requests.",
    });

    const otherUser = buildApp(2);
    const allowed = await request(otherUser).get("/limited");
    expect(allowed.status).toBe(200);
  });
});
