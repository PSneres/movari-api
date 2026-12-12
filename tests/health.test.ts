import request from "supertest";

import app from "../src/app";

describe("GET /health", () => {
  it("returns 200 with the running message", async () => {
    const response = await request(app).get("/health");

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toMatch(/json/);
    expect(response.body.message).toMatch(/^Api is running\s*$/);
  });
});
