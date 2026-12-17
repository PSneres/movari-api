import path from "node:path";

import { Router } from "express";
import type { Request, Response } from "express";
import swaggerUi from "swagger-ui-express";

const OPENAPI_SPEC_PATH = path.resolve(__dirname, "..", "..", "docs", "openapi.yaml");
const OPENAPI_SPEC_URL = "/docs/openapi.yaml";

const router = Router();

function sendOpenapiSpec(_req: Request, res: Response): void {
    res.sendFile(OPENAPI_SPEC_PATH);
}

router.get("/openapi.yaml", sendOpenapiSpec);
router.use(
    swaggerUi.serve,
    swaggerUi.setup(undefined, {
        swaggerUrl: OPENAPI_SPEC_URL,
        customSiteTitle: "Movari API — Docs",
    }),
);

export default router;
