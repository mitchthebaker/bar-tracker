const encoder = new TextEncoder();

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

export function base64UrlDecode(input: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(input)) return null;
  const padded = input.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((input.length + 3) % 4);
  try {
    return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

async function hmacKey(secret: string): Promise<CryptoKey> {
  return crypto.subtle.importKey("raw", encoder.encode(secret), { name: "HMAC", hash: "SHA-256" }, false, [
    "sign",
  ]);
}

export async function hmac(secret: string, message: string): Promise<Uint8Array> {
  const sig = await crypto.subtle.sign("HMAC", await hmacKey(secret), encoder.encode(message));
  return new Uint8Array(sig);
}

export function bytesEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

/**
 * Compares two strings without leaking where they differ: both are HMAC'd
 * first so the comparison is always over equal-length digests.
 */
export async function constantTimeEqual(secret: string, a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([hmac(secret, a), hmac(secret, b)]);
  return bytesEqual(ha, hb);
}

/**
 * Keyed hash of a PIN for storage. A plain hash of a 6-digit PIN can be
 * brute-forced instantly, so the key (SESSION_SECRET) is what protects it.
 * Deterministic, so a sign-in can look the PIN up by its hash.
 */
export async function hashPin(secret: string, pin: string): Promise<string> {
  return base64UrlEncode(await hmac(secret, `access-pin:${pin}`));
}

const PIN_DIGITS = 6;
const PIN_SPACE = 10 ** PIN_DIGITS;
// Largest multiple of PIN_SPACE below 2^32, so `n % PIN_SPACE` has no bias.
const PIN_LIMIT = Math.floor(2 ** 32 / PIN_SPACE) * PIN_SPACE;

/** A uniformly random 6-digit PIN (leading zeros kept). */
export function generatePin(random: () => number = () => crypto.getRandomValues(new Uint32Array(1))[0]!): string {
  let n: number;
  do n = random();
  while (n >= PIN_LIMIT);
  return String(n % PIN_SPACE).padStart(PIN_DIGITS, "0");
}
