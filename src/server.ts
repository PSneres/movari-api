import { getPORT } from "./configs/env.js";
import app from "./app.js";

const PORT = getPORT();

app.listen(PORT, () => {
  console.log(`Server started on port ${PORT}`)
});