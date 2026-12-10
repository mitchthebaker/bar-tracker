import { fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MAX_IMAGE_SIDE, shrinkImage } from "../../src/client/admin/shrink-image";
import { ApiClient } from "../../src/client/api";
import { ICON_COMPONENTS, ItemVisual, itemImageUrl } from "../../src/client/components/item-visual";
import { ITEM_ICONS } from "../../src/shared/icons";
import type { ItemPicture } from "../../src/shared/types";

const wine: ItemPicture = { id: 2, name: "Wine", category: "bar", icon: null, imageVersion: null };

describe("ItemVisual", () => {
  it("draws the guessed icon when no icon was chosen, and the chosen one otherwise", () => {
    const { container, rerender } = render(<ItemVisual item={wine} className="size-11" />);
    const icon = container.querySelector("[data-part=icon]")!;
    expect(icon.getAttribute("data-icon")).toBe("wine");
    expect(icon.getAttribute("aria-hidden")).toBe("true");
    expect(icon.className).toContain("size-11");
    expect(icon.querySelector("svg")).not.toBeNull();

    rerender(<ItemVisual item={{ ...wine, icon: "wine-bottle" }} />);
    expect(container.querySelector("[data-part=icon]")!.getAttribute("data-icon")).toBe("wine-bottle");
  });

  it("shows the photo when there is one, and falls back to the icon if it fails to load", () => {
    const { container, rerender } = render(<ItemVisual item={{ ...wine, imageVersion: "2026-12-10T20:00:00.000Z" }} />);
    const img = container.querySelector("img")!;
    expect(img.getAttribute("src")).toBe("/api/items/2/image?v=2026-12-10T20%3A00%3A00.000Z");
    expect(img.getAttribute("alt")).toBe("");
    expect(container.querySelector("[data-part=icon]")).toBeNull();

    fireEvent.error(img);
    expect(container.querySelector("img")).toBeNull();
    expect(container.querySelector("[data-part=icon]")).not.toBeNull();

    // A new upload (new version) gets another chance to load.
    rerender(<ItemVisual item={{ ...wine, imageVersion: "v2" }} />);
    expect(container.querySelector("img")!.getAttribute("src")).toBe(itemImageUrl(2, "v2"));
  });

  it("has a drawing for every icon", () => {
    for (const icon of ITEM_ICONS) expect(ICON_COMPONENTS[icon], icon).toBeDefined();
  });
});

describe("shrinkImage", () => {
  let canvas: { width: number; height: number; getContext: ReturnType<typeof vi.fn>; toBlob: ReturnType<typeof vi.fn> };
  let ctx: { fillStyle: string; fillRect: ReturnType<typeof vi.fn>; drawImage: ReturnType<typeof vi.fn> };
  let bitmap: { width: number; height: number; close: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    ctx = { fillStyle: "", fillRect: vi.fn(), drawImage: vi.fn() };
    canvas = {
      width: 0,
      height: 0,
      getContext: vi.fn(() => ctx),
      toBlob: vi.fn((done: (b: Blob | null) => void, type: string) => done(new Blob(["jpeg"], { type }))),
    };
    bitmap = { width: 4000, height: 3000, close: vi.fn() };
    const create = document.createElement.bind(document);
    vi.spyOn(document, "createElement").mockImplementation(((tag: string) =>
      tag === "canvas" ? canvas : create(tag)) as typeof document.createElement);
    vi.stubGlobal("createImageBitmap", vi.fn(async () => bitmap));
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scales the longest side down to the limit and encodes a JPEG on white", async () => {
    const out = await shrinkImage(new Blob(["photo"], { type: "image/heic" }));
    expect(out.type).toBe("image/jpeg");
    expect([canvas.width, canvas.height]).toEqual([MAX_IMAGE_SIDE, 384]);
    expect(ctx.fillStyle).toBe("#ffffff");
    expect(ctx.fillRect).toHaveBeenCalledWith(0, 0, MAX_IMAGE_SIDE, 384);
    expect(ctx.drawImage).toHaveBeenCalledWith(bitmap, 0, 0, MAX_IMAGE_SIDE, 384);
    expect(canvas.toBlob).toHaveBeenCalledWith(expect.any(Function), "image/jpeg", 0.85);
    expect(bitmap.close).toHaveBeenCalled();
  });

  it("never enlarges small pictures, and keeps at least 1 px", async () => {
    bitmap.width = 200;
    bitmap.height = 100;
    await shrinkImage(new Blob(["x"]));
    expect([canvas.width, canvas.height]).toEqual([200, 100]);

    bitmap.width = 10_000;
    bitmap.height = 1;
    await shrinkImage(new Blob(["x"]), 100);
    expect([canvas.width, canvas.height]).toEqual([100, 1]);
  });

  it("explains files the browser can't open or process", async () => {
    vi.mocked(createImageBitmap).mockRejectedValueOnce(new DOMException("bad"));
    await expect(shrinkImage(new Blob(["x"]))).rejects.toThrow("That file isn't a picture this browser can open");

    canvas.getContext.mockReturnValueOnce(null);
    await expect(shrinkImage(new Blob(["x"]))).rejects.toThrow("This browser can't process pictures");

    canvas.toBlob.mockImplementationOnce((done: (b: Blob | null) => void) => done(null));
    await expect(shrinkImage(new Blob(["x"]))).rejects.toThrow("This browser can't process pictures");
  });
});

describe("ApiClient.put", () => {
  it("sends a Blob as-is with its own content type", async () => {
    const fetchImpl = vi.fn(async (_input: string, _init?: RequestInit) => new Response(JSON.stringify({ ok: true })));
    const photo = new Blob(["jpeg"], { type: "image/jpeg" });
    expect(await new ApiClient(fetchImpl).put("/admin/items/2/image", photo)).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("/api/admin/items/2/image");
    expect(init).toMatchObject({ method: "PUT", headers: { "Content-Type": "image/jpeg" } });
    expect(init!.body).toBe(photo);
  });
});
