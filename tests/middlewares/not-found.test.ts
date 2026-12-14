import express from "express";
import request from "supertest";

import notFound from "../../src/middlewares/not-found.middleware";
import errorHandler from "../../src/middlewares/error-handler.middleware";

function buildApp() {
  const app = express();

  app.get("/known", (_req, res) => {
    res.json({ ok: true });
  });
  app.use(notFound);
  app.use(errorHandler);

  return app;
}

describe("notFound", () => {
  const app = buildApp();

  it("keeps matching routes working", async () => {
    const response = await request(app).get("/known");

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ ok: true });
  });

  it("returns the API error shape for an unknown route", async () => {
    const response = await request(app).get("/missing");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: "NOT_FOUND_ERROR", message: "Route not found" });
  });
});
