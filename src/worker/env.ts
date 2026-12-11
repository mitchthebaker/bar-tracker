export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Limits PIN attempts per client IP. */
  LOGIN_LIMITER?: RateLimit;
  /** Limits overall API traffic per device (or per IP before sign-in). */
  API_LIMITER?: RateLimit;

  // Secrets (wrangler secret put / .dev.vars)
  /** Optional: event PINs are normally created on the admin page. */
  EVENT_PIN?: string;
  /** The recovery admin PIN: always works, can't be revoked from the app. */
  ADMIN_PIN: string;
  /** Signs session cookies and keys the stored PIN hashes. */
  SESSION_SECRET: string;

  // Plain vars (wrangler.jsonc "vars")
  EVENT_NAME?: string;
  VENMO_HANDLE?: string;
  EVENT_TIMEZONE?: string;
  LOW_STOCK_THRESHOLD?: string;
}

export interface AppVariables {
  session: import("./session").Session;
  /** Set on /api/admin/events/:eventId/* routes. */
  event: import("../shared/types").EventInfo;
}

export type AppContext = { Bindings: Env; Variables: AppVariables };
