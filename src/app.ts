import express from "express";
import healthRouter from "#health/routes";
import errorHandler from "#middlewares/error-handler.middleware";
import notFound from "#middlewares/not-found.middleware";
import jsonParser from "#middlewares/json-parser.middleware";

const app = express();

app.use(jsonParser);
app.use('/health', healthRouter);
app.use(notFound);
app.use(errorHandler);

export default app;