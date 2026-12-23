import { requireAuth } from "#auth/middleware";
import { Router } from "express";
import { validateCompany, validateCompanyParams, validateMember, validateMemberParams } from "./companies.validate.js";
import { create, remove, update, invite, getCompany, listCompanies, listMembers, leave, kick } from "./companies.controllers.js";
import authenticatedRateLimiter from "#middlewares/authenticated-rate-limit.middleware";
import { requireIdempotencyKey } from "#middlewares/idempotency.middleware";

const router = Router();

// Create company
router.post("/", requireAuth, authenticatedRateLimiter, validateCompany, requireIdempotencyKey, create);
// Delete company
router.delete("/:id", requireAuth, authenticatedRateLimiter, validateCompanyParams, validateCompany, requireIdempotencyKey, remove);
// Update Company
router.patch("/:id", requireAuth, authenticatedRateLimiter, validateCompanyParams, validateCompany, requireIdempotencyKey, update);
//Get list of companies
router.get("/", requireAuth, authenticatedRateLimiter, listCompanies);
//Get company
router.get("/:id", requireAuth, authenticatedRateLimiter, validateCompanyParams, getCompany);

//Invite Member
router.post("/:id/members", requireAuth, authenticatedRateLimiter, validateCompanyParams, validateMember, requireIdempotencyKey, invite);
//Get list of members
router.get("/:id/members", requireAuth, authenticatedRateLimiter, validateCompanyParams, listMembers);
//Leave company
router.delete("/:id/members/me", requireAuth, authenticatedRateLimiter, validateCompanyParams, requireIdempotencyKey, leave);
//Delete member from company
router.delete("/:id/members/:userId", requireAuth, authenticatedRateLimiter, validateMemberParams, requireIdempotencyKey, kick);

export default router;