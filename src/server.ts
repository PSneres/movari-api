import { getPort } from "#env";
import app from "./app.js";
import { logger } from "#utils/logger";

const PORT = getPort();

app.listen(PORT, () => {
  logger.info({ PORT }, "Server started");
});