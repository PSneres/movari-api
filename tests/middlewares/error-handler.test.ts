import express from "express";
import request from "supertest";

import errorHandler from "../../src/middlewares/error-handler.middleware";
import { ConflictError } from "../../src/errors/http-errors";

function buildApp() {
  const app = express();

  app.get("/http-error", () => {
    throw new ConflictError("Already exists");
  });

  app.get("/unknown-error", () => {
    throw new Error("boom: internal detail");
  });

  app.use(errorHandler);

  return app;
}

describe("errorHandler", () => {
  const app = buildApp();

  it("returns the status and code of an HttpError", async () => {
    const response = await request(app).get("/http-error");

    expect(response.status).toBe(409);
    expect(response.body).toEqual({ code: "CONFLICT_ERROR", message: "Already exists" });
  });

  it("hides the cause of an unexpected error behind a generic 500", async () => {
    const response = await request(app).get("/unknown-error");

    expect(response.status).toBe(500);
    expect(response.body).toEqual({ code: "INTERNAL_ERROR", message: "Internal server error" });
    expect(JSON.stringify(response.body)).not.toContain("internal detail");
  });
});
