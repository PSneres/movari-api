import { Router } from "express";
import { statusOK } from "#health/controller";

const router = Router();
router.get("/", statusOK);

export default router;