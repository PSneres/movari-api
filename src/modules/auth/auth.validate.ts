import { loginSchema, registerSchema } from "./auth.schemas.js";
import { validateBody } from "#middlewares/validate-body.middleware";

export const validateLogin = validateBody(loginSchema);
export const validateRegister = validateBody(registerSchema);