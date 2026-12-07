export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Limits PIN attempts per client IP. */
  LOGIN_LIMITER?: RateLimit;
  /** Limits overall API traffic per device (or per IP before sign-in). */
  API_LIMITER?: RateLimit;

  // Secrets (wrangler secret put / .dev.vars)
  EVENT_PIN: string;
  ADMIN_PIN: string;
  SESSION_SECRET: string;

  // Plain vars (wrangler.jsonc "vars")
  EVENT_NAME?: string;
  VENMO_HANDLE?: string;
  EVENT_TIMEZONE?: string;
  LOW_STOCK_THRESHOLD?: string;
}

export interface AppVariables {
  session: import("./session").Session;
}

export type AppContext = { Bindings: Env; Variables: AppVariables };
