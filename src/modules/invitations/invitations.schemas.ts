import { MAX_ID } from "#constants/database.constants";
import * as z from "zod";

export const invitationParamsSchema = z.object({ id: z.coerce.number().int().positive().max(MAX_ID) });

export type InvitationParams = z.infer<typeof invitationParamsSchema>;