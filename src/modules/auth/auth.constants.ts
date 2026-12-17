import type { CookieOptions } from "express";

export const SESSION_ERROR_MESSAGE = "Invalid or expired session";
export const TOKEN_COOKIE_NAME = "movari_token";
export const TOKEN_TTL_SECONDS = 7 * 24 * 60 * 60;
export const RENEW_AFTER_SECONDS = 24 * 60 * 60;
export const TOKEN_COOKIE_OPTIONS: CookieOptions = {
    httpOnly: true,
    secure: true,
    sameSite: "lax",
    path: "/api",
    maxAge: TOKEN_TTL_SECONDS * 1000,
}