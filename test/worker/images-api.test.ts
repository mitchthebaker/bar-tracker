import { env } from "cloudflare:workers";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/worker/app";
import { getItemImage } from "../../src/worker/db";
import type { Env } from "../../src/worker/env";
import { sniffImageType } from "../../src/worker/images";
import { MAX_IMAGE_BYTES } from "../../src/worker/schemas";
import { BASE, call, db, json, loginAdmin, loginCashier, resetDb, seedItem } from "./helpers";

const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 9, 9]);
const WEBP = new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WEBPVP8 ");

const app = createApp();

/** Sends raw bytes (call() only sends JSON or text). */
function upload(path: string, cookie: string, body: Uint8Array, contentType?: string, method = "PUT") {
  const headers: Record<string, string> = { Cookie: cookie, Origin: BASE, "CF-Connecting-IP": "192.0.2.9" };
  if (contentType) headers["Content-Type"] = contentType;
  return app.fetch(new Request(`${BASE}${path}`, { method, headers, body }), env as unknown as Env);
}

let admin: string;
let wine: number;

beforeEach(async () => {
  await resetDb();
  admin = await loginAdmin();
  wine = await seedItem({ name: "Wine", priceCents: 800 });
});

describe("sniffImageType", () => {
  it("recognises JPEG, PNG and WebP signatures and nothing else", () => {
    expect(sniffImageType(JPEG)).toBe("image/jpeg");
    expect(sniffImageType(PNG)).toBe("image/png");
    expect(sniffImageType(WEBP)).toBe("image/webp");
    expect(sniffImageType(new TextEncoder().encode("RIFF\u0000\u0000\u0000\u0000WAVEfmt "))).toBeNull();
    expect(sniffImageType(new TextEncoder().encode("<svg xmlns='http://www.w3.org/2000/svg'/>"))).toBeNull();
    expect(sniffImageType(new Uint8Array([0xff, 0xd8]))).toBeNull();
    expect(sniffImageType(new Uint8Array())).toBeNull();
  });
});

describe("item photos", () => {
  it("uploads, serves with long-lived caching, replaces and removes a photo", async () => {
    const res = await upload(`/api/admin/items/${wine}/image`, admin, JPEG, "image/jpeg");
    expect(res.status).toBe(200);
    const { item } = await json(res);
    expect(item).toMatchObject({ name: "Wine", icon: null, imageVersion: expect.any(String) });
    expect(res.headers.get("Cache-Control")).toBe("no-store");

    const cashier = await loginCashier();
    const img = await call(`/api/items/${wine}/image?v=${item.imageVersion}`, { cookie: cashier });
    expect(img.status).toBe(200);
    expect(img.headers.get("Content-Type")).toBe("image/jpeg");
    expect(img.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(img.headers.get("X-Content-Type-Options")).toBe("nosniff");
    expect(new Uint8Array(await img.arrayBuffer())).toEqual(JPEG);

    // The cashier menu carries the same version, so the tile's URL matches.
    const menu = await json(await call("/api/items", { cookie: cashier }));
    expect(menu.items[0].imageVersion).toBe(item.imageVersion);

    // Replacing changes the version and the bytes (admins can view photos too).
    await new Promise((r) => setTimeout(r, 5));
    const replaced = await json(await upload(`/api/admin/items/${wine}/image`, admin, PNG, "image/png; charset=binary"));
    expect(replaced.item.imageVersion).not.toBe(item.imageVersion);
    const png = await call(`/api/items/${wine}/image`, { cookie: admin });
    expect(png.headers.get("Content-Type")).toBe("image/png");
    expect(new Uint8Array(await png.arrayBuffer())).toEqual(PNG);

    const removed = await call(`/api/admin/items/${wine}/image`, { cookie: admin, method: "DELETE" });
    expect((await json(removed)).item.imageVersion).toBeNull();
    const gone = await call(`/api/items/${wine}/image`, { cookie: cashier });
    expect(gone.status).toBe(404);
    expect(gone.headers.get("Cache-Control")).toBe("no-store");
    expect(await json(gone)).toEqual({ error: "No photo for this item" });
  });

  it("accepts WebP", async () => {
    const res = await upload(`/api/admin/items/${wine}/image`, admin, WEBP, "image/webp");
    expect(res.status).toBe(200);
    expect((await getItemImage(db(), wine))?.contentType).toBe("image/webp");
  });

  it("rejects other content types, and bytes that don't match the declared type", async () => {
    for (const type of [undefined, "image/svg+xml", "text/html", "application/json"]) {
      const res = await upload(`/api/admin/items/${wine}/image`, admin, JPEG, type);
      expect(res.status, type).toBe(415);
      expect(await json(res)).toEqual({ error: "Upload a JPEG, PNG or WebP image" });
    }
    for (const [bytes, type] of [
      [PNG, "image/jpeg"],
      [new TextEncoder().encode("<html>"), "image/png"],
      [new Uint8Array(), "image/jpeg"],
    ] as const) {
      const res = await upload(`/api/admin/items/${wine}/image`, admin, bytes, type);
      expect(res.status).toBe(400);
      expect(await json(res)).toEqual({ error: "That file isn't a valid image" });
    }
    expect(await getItemImage(db(), wine)).toBeNull();
  });

  it("allows photos up to the image cap, but keeps the small limit everywhere else", async () => {
    const big = new Uint8Array(MAX_IMAGE_BYTES);
    big.set(JPEG);
    expect((await upload(`/api/admin/items/${wine}/image`, admin, big, "image/jpeg")).status).toBe(200);

    const tooBig = new Uint8Array(MAX_IMAGE_BYTES + 1);
    tooBig.set(JPEG);
    const res = await upload(`/api/admin/items/${wine}/image`, admin, tooBig, "image/jpeg");
    expect(res.status).toBe(413);
    expect(await json(res)).toEqual({ error: "Request too large" });

    // The same size elsewhere (even as a PUT or to the photo path with POST) is still refused.
    const patch = await upload(`/api/admin/items/${wine}`, admin, big, "application/json", "PATCH");
    expect(patch.status).toBe(413);
    const post = await upload(`/api/admin/items/${wine}/image`, admin, big, "image/jpeg", "POST");
    expect(post.status).toBe(413);
  });

  it("returns 404 for photos of items that don't exist, and 400 for bad ids", async () => {
    const missing = await upload("/api/admin/items/999/image", admin, JPEG, "image/jpeg");
    expect(missing.status).toBe(404);
    expect(await json(missing)).toEqual({ error: "Item not found" });
    const del = await call("/api/admin/items/999/image", { cookie: admin, method: "DELETE" });
    expect(del.status).toBe(404);
    expect((await call("/api/items/abc/image", { cookie: admin })).status).toBe(400);
  });

  it("requires an admin to change photos and any session to view them", async () => {
    const cashier = await loginCashier();
    expect((await upload(`/api/admin/items/${wine}/image`, cashier, JPEG, "image/jpeg")).status).toBe(401);
    expect((await call(`/api/admin/items/${wine}/image`, { cookie: cashier, method: "DELETE" })).status).toBe(401);

    await upload(`/api/admin/items/${wine}/image`, admin, JPEG, "image/jpeg");
    const anon = await call(`/api/items/${wine}/image`);
    expect(anon.status).toBe(401);
    expect(await json(anon)).toEqual({ error: "Sign-in required" });
  });

  it("removing a photo that isn't there is fine", async () => {
    const res = await call(`/api/admin/items/${wine}/image`, { cookie: admin, method: "DELETE" });
    expect(res.status).toBe(200);
    expect((await json(res)).item.imageVersion).toBeNull();
  });
});

describe("item icons", () => {
  it("defaults to automatic, can be chosen, cleared and is validated", async () => {
    const created = await json(
      await call("/api/admin/events/1/items", {
        cookie: admin,
        body: { name: "Lemonade", category: "bar", priceCents: 300, saleUnit: "cup", purchaseUnit: "cup", unitsPerPurchase: 1 },
      }),
    );
    expect(created.item.icon).toBeNull();

    const set = await call(`/api/admin/items/${created.item.id}`, { cookie: admin, method: "PATCH", body: { icon: "soda" } });
    expect((await json(set)).item).toMatchObject({ icon: "soda", name: "Lemonade" });
    const cashier = await loginCashier();
    const menu = await json(await call("/api/items", { cookie: cashier }));
    expect(menu.items.find((i: { name: string }) => i.name === "Lemonade").icon).toBe("soda");

    // Saving other fields leaves the icon alone; null goes back to automatic.
    const renamed = await call(`/api/admin/items/${created.item.id}`, { cookie: admin, method: "PATCH", body: { priceCents: 350 } });
    expect((await json(renamed)).item.icon).toBe("soda");
    const cleared = await call(`/api/admin/items/${created.item.id}`, { cookie: admin, method: "PATCH", body: { icon: null } });
    expect((await json(cleared)).item.icon).toBeNull();

    const bad = await call(`/api/admin/items/${created.item.id}`, { cookie: admin, method: "PATCH", body: { icon: "rocket" } });
    expect(bad.status).toBe(400);
  });
});
