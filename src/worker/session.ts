import type { Context, MiddlewareHandler } from "hono";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { isCashierSessionActive, isPinActive } from "./db";
import { base64UrlDecode, base64UrlEncode, bytesEqual, hmac } from "./crypto";
import type { AppContext } from "./env";
import { jsonError } from "./http";

export type Role = "cashier" | "admin";

export interface Session {
  role: Role;
  name: string;
  deviceId: string;
  exp: number; // epoch ms
  /** The access_pins row used to sign in; null/absent for the PIN secrets. */
  pinId?: number | null;
  /** Cashiers only: the event they sell for (ADR-023). */
  eventId?: number;
}

/** A signed-in cashier's session always names its event. */
export type CashierSession = Session & { eventId: number };

export const COOKIE_NAMES: Record<Role, string> = {
  cashier: "bt_cashier",
  admin: "bt_admin",
};

/** Sessions last one long event night. */
export const SESSION_TTL_MS = 16 * 60 * 60 * 1000;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

export async function signSession(secret: string, session: Session): Promise<string> {
  const payload = base64UrlEncode(encoder.encode(JSON.stringify(session)));
  const sig = base64UrlEncode(await hmac(secret, payload));
  return `${payload}.${sig}`;
}

export async function verifySession(
  secret: string,
  token: string | undefined,
  role: Role,
  now = Date.now(),
): Promise<Session | null> {
  if (!token) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [payload, sig] = parts as [string, string];
  const sigBytes = base64UrlDecode(sig);
  if (!sigBytes || !bytesEqual(sigBytes, await hmac(secret, payload))) return null;
  const json = base64UrlDecode(payload);
  if (!json) return null;
  let session: Session;
  try {
    session = JSON.parse(decoder.decode(json)) as Session;
  } catch {
    return null;
  }
  if (session.role !== role || typeof session.exp !== "number" || session.exp <= now) return null;
  return session;
}

export async function startSession(c: Context<AppContext>, session: Session): Promise<void> {
  const token = await signSession(c.env.SESSION_SECRET, session);
  setCookie(c, COOKIE_NAMES[session.role], token, {
    httpOnly: true,
    secure: true,
    sameSite: "Strict",
    path: "/",
    maxAge: Math.floor(SESSION_TTL_MS / 1000),
  });
}

export function endSession(c: Context<AppContext>, role: Role): void {
  deleteCookie(c, COOKIE_NAMES[role], { path: "/", secure: true });
}

async function activeSession(c: Context<AppContext>, role: Role): Promise<Session | null> {
  const session = await verifySession(c.env.SESSION_SECRET, getCookie(c, COOKIE_NAMES[role]), role);
  if (!session) return null;
  // A revoked PIN ends every session it started; so does archiving a cashier's
  // event. Sessions from the PIN secrets have no pinId; rotating SESSION_SECRET
  // is how those end early.
  const pinId = session.pinId ?? null;
  if (role === "cashier") {
    // Cookies from before events existed carry no event: those sign in again.
    if (typeof session.eventId !== "number") return null;
    return (await isCashierSessionActive(c.env.DB, session.eventId, pinId)) ? session : null;
  }
  return pinId === null || (await isPinActive(c.env.DB, pinId, role)) ? session : null;
}

export function requireSession(role: Role): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const session = await activeSession(c, role);
    if (!session) return jsonError(c, 401, role === "admin" ? "Admin sign-in required" : "Sign-in required");
    c.set("session", session);
    await next();
  };
}

/** For what both apps show (item photos): a cashier or an admin session. */
export const requireAnySession: MiddlewareHandler<AppContext> = async (c, next) => {
  const session = (await activeSession(c, "cashier")) ?? (await activeSession(c, "admin"));
  if (!session) return jsonError(c, 401, "Sign-in required");
  c.set("session", session);
  await next();
};
