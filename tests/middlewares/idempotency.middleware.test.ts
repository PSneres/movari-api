import { randomUUID } from "node:crypto";
import { EventEmitter } from "node:events";

import express from "express";
import type { Request, Response } from "express";
import request from "supertest";

import { IdempotencyKeyReused } from "../../src/errors/http-errors";
import errorHandler from "../../src/middlewares/error-handler.middleware";
import { requireIdempotencyKey } from "../../src/middlewares/idempotency.middleware";

type RouteHandler = (req: Request, res: Response) => void | Promise<void>;

function buildApp(handler: RouteHandler) {
  const app = express();

  app.use((req, res, next) => {
    const rawUserId = req.get("X-Test-User-Id");
    res.locals.user = { id: rawUserId ? Number(rawUserId) : 1 };
    next();
  });

  app.post("/resource", requireIdempotencyKey, handler);
  app.use(errorHandler);

  return app;
}

function post(app: express.Express, key?: string, userId = 1) {
  const pending = request(app).post("/resource").set("X-Test-User-Id", String(userId));

  if (key !== undefined) {
    pending.set("Idempotency-Key", key);
  }

  return pending;
}

describe("requireIdempotencyKey", () => {
  it("rejects a missing Idempotency-Key header with 400 without running the handler", async () => {
    let calls = 0;
    const app = buildApp((_req, res) => {
      calls += 1;
      res.status(201).json({ ok: true });
    });

    const response = await post(app);

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });
    expect(calls).toBe(0);
  });

  it("rejects a non-UUID Idempotency-Key header with 400 without running the handler", async () => {
    let calls = 0;
    const app = buildApp((_req, res) => {
      calls += 1;
      res.status(201).json({ ok: true });
    });

    const response = await post(app, "not-a-uuid");

    expect(response.status).toBe(400);
    expect(response.body).toEqual({
      code: "BAD_REQUEST_ERROR",
      message: "Idempotency-Key header is required and must be a valid UUID.",
    });
    expect(calls).toBe(0);
  });

  it("runs a first request and rejects a repeat after success with 409 IDEMPOTENCY_KEY_REUSED", async () => {
    let calls = 0;
    const app = buildApp((_req, res) => {
      calls += 1;
      res.status(201).json({ ok: true });
    });
    const key = randomUUID();

    const first = await post(app, key);
    expect(first.status).toBe(201);

    const repeated = await post(app, key);
    expect(repeated.status).toBe(409);
    expect(repeated.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(repeated.body.message).toMatch(/already used/i);
    expect(calls).toBe(1);
  });

  it("rejects concurrent and later repeats while keeping the entry of an in-progress request", async () => {
    let calls = 0;
    let release!: () => void;
    let signalEntered!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const entered = new Promise<void>((resolve) => {
      signalEntered = resolve;
    });
    const app = buildApp(async (_req, res) => {
      calls += 1;
      signalEntered();
      await gate;
      res.status(201).json({ ok: true });
    });
    const key = randomUUID();

    const firstPromise = post(app, key).then((response) => response);
    await entered;

    const during = await post(app, key);
    expect(during.status).toBe(409);
    expect(during.body).toEqual({
      code: "IDEMPOTENCY_KEY_REUSED",
      message: "A request with this Idempotency-Key is still being processed.",
    });

    const duringAgain = await post(app, key);
    expect(duringAgain.status).toBe(409);

    release();
    const first = await firstPromise;
    expect(first.status).toBe(201);

    const afterSuccess = await post(app, key);
    expect(afterSuccess.status).toBe(409);
    expect(afterSuccess.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(afterSuccess.body.message).toMatch(/already used/i);
    expect(calls).toBe(1);
  });

  it("releases the key when the operation fails so the same key can be retried", async () => {
    let calls = 0;
    const app = buildApp((_req, res) => {
      calls += 1;

      if (calls === 1) {
        res.status(409).json({ code: "CONFLICT_ERROR", message: "Company limit reached." });
        return;
      }

      res.status(201).json({ ok: true });
    });
    const key = randomUUID();

    const failed = await post(app, key);
    expect(failed.status).toBe(409);

    const retried = await post(app, key);
    expect(retried.status).toBe(201);
    expect(calls).toBe(2);

    const repeated = await post(app, key);
    expect(repeated.status).toBe(409);
    expect(repeated.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
    expect(repeated.body.message).toMatch(/already used/i);
    expect(calls).toBe(2);
  });

  it("scopes keys per user", async () => {
    let calls = 0;
    const app = buildApp((_req, res) => {
      calls += 1;
      res.status(201).json({ ok: true });
    });
    const key = randomUUID();

    const userOne = await post(app, key, 1);
    expect(userOne.status).toBe(201);

    const userTwo = await post(app, key, 2);
    expect(userTwo.status).toBe(201);

    const userOneAgain = await post(app, key, 1);
    expect(userOneAgain.status).toBe(409);

    const userTwoAgain = await post(app, key, 2);
    expect(userTwoAgain.status).toBe(409);

    expect(calls).toBe(2);
  });

  it("keeps a successful key for one minute measured from completion", async () => {
    let now = 1_000_000;
    const nowSpy = jest.spyOn(Date, "now").mockImplementation(() => now);

    try {
      let calls = 0;
      let release!: () => void;
      let signalEntered!: () => void;
      const gate = new Promise<void>((resolve) => {
        release = resolve;
      });
      const entered = new Promise<void>((resolve) => {
        signalEntered = resolve;
      });
      const app = buildApp(async (_req, res) => {
        calls += 1;
        signalEntered();
        await gate;
        res.status(201).json({ ok: true });
      });
      const key = randomUUID();

      const firstPromise = post(app, key).then((response) => response);
      await entered;

      now += 30_000;
      release();
      const first = await firstPromise;
      expect(first.status).toBe(201);

      now += 31_000;
      const blockedAfterCompletion = await post(app, key);
      expect(blockedAfterCompletion.status).toBe(409);
      expect(blockedAfterCompletion.body.code).toBe("IDEMPOTENCY_KEY_REUSED");
      expect(blockedAfterCompletion.body.message).toMatch(/already used/i);

      now += 60_000;
      const expired = await post(app, key);
      expect(expired.status).toBe(201);
      expect(calls).toBe(2);
    } finally {
      nowSpy.mockRestore();
    }
  });

  it("does not release the key on a transport close before finish and releases it after expiry", () => {
    const nowSpy = jest.spyOn(Date, "now").mockReturnValue(2_000_000);

    try {
      const key = randomUUID();
      const req = {
        get: (name: string) => (name === "Idempotency-Key" ? key : undefined),
      } as unknown as Request;

      const firstRes = Object.assign(new EventEmitter(), {
        locals: { user: { id: 77 } },
      }) as unknown as Response;
      const firstNext = jest.fn();

      requireIdempotencyKey(req, firstRes, firstNext);
      expect(firstNext).toHaveBeenCalledWith();

      firstRes.emit("close");

      const secondNext = jest.fn();
      requireIdempotencyKey(req, firstRes, secondNext);
      expect(secondNext).toHaveBeenCalledTimes(1);
      const reused = secondNext.mock.calls[0][0] as IdempotencyKeyReused;
      expect(reused).toBeInstanceOf(IdempotencyKeyReused);
      expect(reused.status).toBe(409);
      expect(reused.code).toBe("IDEMPOTENCY_KEY_REUSED");

      nowSpy.mockReturnValue(2_061_000);
      const thirdRes = Object.assign(new EventEmitter(), {
        locals: { user: { id: 77 } },
      }) as unknown as Response;
      const thirdNext = jest.fn();

      requireIdempotencyKey(req, thirdRes, thirdNext);
      expect(thirdNext).toHaveBeenCalledWith();
    } finally {
      nowSpy.mockRestore();
    }
  });
});
