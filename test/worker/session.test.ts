import { describe, expect, it } from "vitest";
import { base64UrlDecode, base64UrlEncode, bytesEqual, constantTimeEqual, hmac } from "../../src/worker/crypto";
import { signSession, verifySession, type Session } from "../../src/worker/session";

const SECRET = "s3cret";
const session: Session = { role: "cashier", name: "Sam", deviceId: "dev-1", exp: Date.now() + 60_000 };
const enc = new TextEncoder();

describe("crypto helpers", () => {
  it("round-trips base64url", () => {
    const bytes = new Uint8Array([0, 251, 255, 62, 63]);
    const encoded = base64UrlEncode(bytes);
    expect(encoded).not.toMatch(/[+/=]/);
    expect(base64UrlDecode(encoded)).toEqual(bytes);
  });

  it("rejects invalid base64url", () => {
    expect(base64UrlDecode("not valid!")).toBeNull();
    expect(base64UrlDecode("A")).toBeNull();
  });

  it("compares bytes", () => {
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 2]))).toBe(true);
    expect(bytesEqual(new Uint8Array([1, 2]), new Uint8Array([1, 3]))).toBe(false);
    expect(bytesEqual(new Uint8Array([1]), new Uint8Array([1, 2]))).toBe(false);
  });

  it("compares strings in constant time", async () => {
    expect(await constantTimeEqual(SECRET, "2468", "2468")).toBe(true);
    expect(await constantTimeEqual(SECRET, "2468", "2469")).toBe(false);
    expect(await constantTimeEqual(SECRET, "", "2468")).toBe(false);
  });
});

describe("session tokens", () => {
  it("round-trips a valid session", async () => {
    const token = await signSession(SECRET, session);
    expect(await verifySession(SECRET, token, "cashier")).toEqual(session);
  });

  it("rejects missing, malformed, forged and wrong-secret tokens", async () => {
    const token = await signSession(SECRET, session);
    expect(await verifySession(SECRET, undefined, "cashier")).toBeNull();
    expect(await verifySession(SECRET, "abc", "cashier")).toBeNull();
    expect(await verifySession(SECRET, "a.b.c", "cashier")).toBeNull();
    expect(await verifySession(SECRET, `${token.split(".")[0]}.!!!`, "cashier")).toBeNull();
    expect(await verifySession("other-secret", token, "cashier")).toBeNull();
    const forged = base64UrlEncode(enc.encode(JSON.stringify({ ...session, role: "admin" })));
    expect(await verifySession(SECRET, `${forged}.${token.split(".")[1]}`, "admin")).toBeNull();
  });

  it("rejects the wrong role and expired sessions", async () => {
    const token = await signSession(SECRET, session);
    expect(await verifySession(SECRET, token, "admin")).toBeNull();
    expect(await verifySession(SECRET, token, "cashier", session.exp)).toBeNull();
    const noExp = await signSession(SECRET, { ...session, exp: "never" as unknown as number });
    expect(await verifySession(SECRET, noExp, "cashier")).toBeNull();
  });

  it("rejects correctly signed but undecodable payloads", async () => {
    const sign = async (payload: string) => `${payload}.${base64UrlEncode(await hmac(SECRET, payload))}`;
    expect(await verifySession(SECRET, await sign("@@@"), "cashier")).toBeNull();
    expect(await verifySession(SECRET, await sign(base64UrlEncode(enc.encode("{not json"))), "cashier")).toBeNull();
  });
});
