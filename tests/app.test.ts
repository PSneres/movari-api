import request from "supertest";

import app from "../src/app";

describe("application wiring", () => {
  it("returns 404 with the API error shape for an unknown route", async () => {
    const response = await request(app).get("/does-not-exist");

    expect(response.status).toBe(404);
    expect(response.body).toEqual({ code: "NOT_FOUND_ERROR", message: "Route not found" });
  });

  it("rejects malformed JSON before routing", async () => {
    const response = await request(app)
      .post("/api/health")
      .set("Content-Type", "application/json")
      .send('{"broken":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: "BAD_REQUEST_ERROR", message: "Invalid JSON body" });
  });

  it("falls through to 404 for a valid body on an unsupported method", async () => {
    const response = await request(app).post("/api/health").send({ ping: true });

    expect(response.status).toBe(404);
    expect(response.body.code).toBe("NOT_FOUND_ERROR");
  });
});
