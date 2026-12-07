import type { Context, MiddlewareHandler } from "hono";
import type { AppContext, Env } from "./env";
import { jsonError } from "./http";

export function clientIp(c: Context): string {
  return c.req.header("CF-Connecting-IP") ?? "unknown";
}

type LimiterName = "LOGIN_LIMITER" | "API_LIMITER";

/**
 * Applies a Cloudflare Rate Limiting binding. When the binding is not
 * configured the request is allowed (limits are a deployment concern).
 */
export function rateLimit(
  binding: LimiterName,
  key: (c: Context<AppContext>) => string | Promise<string>,
): MiddlewareHandler<AppContext> {
  return async (c, next) => {
    const limiter = (c.env as Env)[binding];
    if (limiter) {
      const { success } = await limiter.limit({ key: `${binding}:${await key(c)}` });
      if (!success) {
        c.header("Retry-After", "60");
        return jsonError(c, 429, "Too many requests. Please wait a minute and try again.");
      }
    }
    await next();
  };
}
