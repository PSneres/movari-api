import { requireAuth } from "#auth/middleware";
import authenticatedRateLimiter from "#middlewares/authenticated-rate-limit.middleware";
import { Router } from "express"
import { validateInviteParams } from "./invitations.validate.js";
import { accept, decline, list } from "./invitations.controllers.js";
import { requireIdempotencyKey } from "#middlewares/idempotency.middleware";

const router = Router();

router.get("/", requireAuth, authenticatedRateLimiter, list);
router.post("/:id/accept", requireAuth, authenticatedRateLimiter, validateInviteParams, requireIdempotencyKey, accept);
router.post("/:id/decline", requireAuth, authenticatedRateLimiter, validateInviteParams, requireIdempotencyKey, decline);

export default router;