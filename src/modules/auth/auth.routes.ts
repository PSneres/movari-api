import { Router } from "express";
import { login, logout, register, getCurrentUser } from "./auth.controllers.js";
import { registerLimiter, loginLimiter } from "./auth.rate-limiters.js";
import { validateLogin, validateRegister } from "./auth.validate.js";
import { requireAuth } from "./auth.middleware.js";
import authenticatedRateLimiter from "#middlewares/authenticated-rate-limit.middleware";

const router = Router();
router.post("/register", registerLimiter, validateRegister, register);
router.post("/login", validateLogin, loginLimiter, login);
router.post("/logout", logout);
router.get("/me", requireAuth, authenticatedRateLimiter, getCurrentUser);

export default router;