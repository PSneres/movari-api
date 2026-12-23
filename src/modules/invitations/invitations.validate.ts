import { invitationParamsSchema } from "./invitations.schemas.js";
import { validateParams } from "#middlewares/validate-params.middleware";

export const validateInviteParams = validateParams(invitationParamsSchema);