import * as z from "zod";

const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(255));

export const registerSchema = z.object({
    name: z.string().trim().min(1).max(255),
    email: emailSchema,
    password: z.string().min(8).max(72)
});

export const loginSchema = z.object({
    email: emailSchema,
    password: z.string().min(1).max(72)
});

const MAX_USER_ID = 2_147_483_647; // PostgreSQL INTEGER upper bound

export const tokenPayloadSchema = z.object({
    sub: z
        .string()
        .regex(/^[1-9]\d*$/)
        .refine((value) => Number(value) <= MAX_USER_ID),
    pwdAt: z.number().int().nonnegative(),
    iat: z.number().int().nonnegative()
});

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type TokenPayload = z.infer<typeof tokenPayloadSchema>;