import express from "express";
import request from "supertest";

import jsonParser from "../../src/middlewares/json-parser.middleware";
import errorHandler from "../../src/middlewares/error-handler.middleware";

function buildApp() {
  const app = express();

  app.use(jsonParser);
  app.post("/echo", (req, res) => {
    res.json(req.body);
  });
  app.use(errorHandler);

  return app;
}

describe("jsonParser", () => {
  const app = buildApp();

  it("parses a valid JSON body", async () => {
    const response = await request(app).post("/echo").send({ name: "Product" });

    expect(response.status).toBe(200);
    expect(response.body).toEqual({ name: "Product" });
  });

  it("converts malformed JSON into a BadRequestError", async () => {
    const response = await request(app)
      .post("/echo")
      .set("Content-Type", "application/json")
      .send('{"name":');

    expect(response.status).toBe(400);
    expect(response.body).toEqual({ code: "BAD_REQUEST_ERROR", message: "Invalid JSON body" });
  });
});
