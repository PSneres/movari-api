import { getPort } from "#env";
import app from "./app.js";

const PORT = getPort();

app.listen(PORT, () => {
  console.log(`Server started on port ${PORT}`)
});