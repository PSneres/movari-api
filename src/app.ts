import express from "express";
import healthRouter from "#health/routes";
import errorHandler from "#middlewares/error-handler.middleware";
import notFound from "#middlewares/not-found.middleware";
import jsonParser from "#middlewares/json-parser.middleware";
import cookieParser from "cookie-parser";
import cors from "cors";
import corsOptions from "./configs/cors-options.js";
import authRouter from "#auth/routes";
import companyRouter from "#companies/routes";
import invitationsRouter from "#invitations/routes";
import docsRouter from "./configs/swagger.js"

const app = express();

app.set("trust proxy", 1);
app.use(cors(corsOptions));
app.use(cookieParser());
app.use(jsonParser);
app.use("/api/health", healthRouter);
app.use("/api/auth", authRouter);
app.use("/api/companies", companyRouter);
app.use("/api/invitations", invitationsRouter);
app.use("/docs", docsRouter);
app.use(notFound);
app.use(errorHandler);

export default app;