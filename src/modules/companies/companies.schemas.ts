import { MAX_ID } from "#constants/database.constants";
import * as z from "zod";

const idParamsSchema = z.coerce.number().int().positive().max(MAX_ID);

export const companySchema = z.object({
    name: z.string().trim().min(1).max(255).regex(/^[\p{L}\p{M}\p{N} .,'&+\-()\/#°ªº@_]+$/u)
});

export const companyParamsSchema = z.object({ id: idParamsSchema });

export const memberSchema = z.object({ userId: z.number().int().positive().max(MAX_ID) });

export const memberParamsSchema = z.object({
    id: idParamsSchema,
    userId: idParamsSchema
})

export type CompanyInput = z.infer<typeof companySchema>;
export type CompanyParams = z.infer<typeof companyParamsSchema>;
export type MemberInput = z.infer<typeof memberSchema>;
export type MemberParams  = z.infer<typeof memberParamsSchema>;