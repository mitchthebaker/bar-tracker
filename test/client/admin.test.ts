import { beforeEach, describe, expect, it } from "vitest";
import { AdminApp, readItemForm } from "../../src/client/admin";
import { h } from "../../src/client/dom";
import type { AdminItem, Report, Sale } from "../../src/shared/types";
import { byText, click, FakeServer, flush, setValue, submit } from "./fake-api";

const wine: AdminItem = {
  id: 2,
  name: "Wine",
  category: "bar",
  priceCents: 800,
  saleUnit: "glass",
  purchaseUnit: "bottle",
  unitsPerPurchase: 5,
  startingQty: 12,
  endingCount: 2.5,
  active: true,
  sortOrder: 20,
  soldUnits: 47,
  revenueCents: 37600,
  remainingUnits: 13,
  expectedRemaining: 2.6,
  variance: -0.1,
};
const retired: AdminItem = { ...wine, id: 3, name: "Retired", active: false, endingCount: null, variance: null };

const report = (overrides: Partial<Report> = {}): Report => ({
  generatedAt: "2026-12-12T23:00:00.000Z",
  totals: { salesCount: 40, voidedCount: 2, itemsSold: 47, revenueCents: 37600 },
  byCashier: [{ cashier: "Sam", salesCount: 40, revenueCents: 37600 }],
  items: [wine, retired],
  ...overrides,
});

const sale = (overrides: Partial<Sale> = {}): Sale => ({
  id: "s1",
  cashier: "Sam",
  totalCents: 1600,
  itemCount: 2,
  createdAt: "2026-12-12T20:00:00.000Z",
  voidedAt: null,
  voidedBy: null,
  lines: [{ itemId: 2, itemName: "Wine", qty: 2, unitPriceCents: 800, lineTotalCents: 1600 }],
  ...overrides,
});

let server: FakeServer;
let root: HTMLElement;
let confirmAnswer: boolean;

function signedInServer() {
  return new FakeServer()
    .on("GET /config", { eventName: "Ice Gala", venmoHandle: "" })
    .on("GET /admin/session", { role: "admin", name: "Admin" })
    .on("GET /admin/report", report())
    .on("GET /admin/sales", { sales: [sale(), sale({ id: "s0", voidedAt: "x", voidedBy: "Sam" })] });
}

async function started(): Promise<AdminApp> {
  const app = new AdminApp(root, { api: server.client(), confirm: () => confirmAnswer });
  await app.start();
  return app;
}

const card = (name: string) => root.querySelector<HTMLFormElement>(`form[data-item="${name}"]`)!;

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app")!;
  server = signedInServer();
  confirmAnswer = true;
});

describe("admin sign-in", () => {
  it("shows the PIN form without an error when not signed in", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    await started();
    expect(root.querySelector("#admin-pin")).not.toBeNull();
    expect(root.querySelector(".alert")).toBeNull();
  });

  it("signs in and shows the dashboard", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    server.on("POST /admin/session", { role: "admin", name: "Admin" });
    await started();
    setValue(root, "#admin-pin", "135790");
    await submit(root.querySelector("form")!);
    expect(server.callsTo("POST", "/admin/session")[0]!.body).toEqual({ pin: "135790" });
    expect(root.querySelector(".stats")!.textContent).toContain("$376.00");
  });

  it("shows a wrong-PIN error", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    server.fail("POST /admin/session", 401, "Incorrect admin PIN");
    await started();
    await submit(root.querySelector("form")!);
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Incorrect admin PIN");
  });

  it("shows other startup errors, with a generic fallback for non-Errors", async () => {
    server.fail("GET /config", 500, "Something went wrong");
    await started();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Something went wrong");

    const api = signedInServer().client();
    api.get = () => Promise.reject("boom");
    await new AdminApp(root, { api, confirm: () => true }).start();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Something went wrong");
  });

  it("signs out", async () => {
    server.on("DELETE /admin/session", { ok: true });
    const app = await started();
    await click(byText(root, "button", "Sign out"));
    await flush();
    expect(app.state.signedIn).toBe(false);
    expect(root.querySelector("#admin-pin")).not.toBeNull();
  });
});

describe("dashboard", () => {
  it("renders totals, cashiers, exports, inventory and sales", async () => {
    await started();
    const stats = root.querySelector(".stats")!.textContent!;
    expect(stats).toContain("Revenue$376.00");
    expect(stats).toContain("Sales40");
    expect(stats).toContain("Items sold47");
    expect(stats).toContain("Voided2");
    expect(root.querySelector(".summary table")!.textContent).toContain("Sam40$376.00");
    expect([...root.querySelectorAll(".export-links a")].map((a) => a.getAttribute("href"))).toEqual([
      "/api/admin/export.xlsx",
      "/api/admin/export/reconciliation.csv",
      "/api/admin/export/sales.csv",
      "/api/admin/export/lines.csv",
    ]);
    const wineCard = card("Wine");
    expect((wineCard.elements.namedItem("price") as HTMLInputElement).value).toBe("8.00");
    expect((wineCard.elements.namedItem("endingCount") as HTMLInputElement).value).toBe("2.5");
    expect(wineCard.querySelector(".item-stats")!.textContent).toBe("Sold47 glassesExpected left2.6 bottlesVariance-0.1Revenue$376.00");
    expect(card("Retired").className).toContain("inactive");
    expect(card("Retired").querySelector(".item-stats")!.textContent).toContain("Variance—");
    expect((card("Retired").elements.namedItem("endingCount") as HTMLInputElement).value).toBe("");
    expect(card("new").querySelector("button")!.textContent).toBe("Add item");
    expect(root.querySelector(".sales tbody tr.voided")!.textContent).toContain("Voided by Sam");
  });

  it("hides the cashier table and sales list when empty", async () => {
    server.on("GET /admin/report", report({ byCashier: [] }));
    server.on("GET /admin/sales", { sales: [] });
    await started();
    expect(root.querySelector(".summary table")).toBeNull();
    expect(root.textContent).toContain("No sales yet.");
  });
});

describe("editing items", () => {
  it("saves changes to an existing item", async () => {
    server.on("PATCH /admin/items/2", { item: wine });
    await started();
    const form = card("Wine");
    setValue(form, "[name=startingQty]", "13");
    setValue(form, "[name=endingCount]", "");
    setValue(form, "[name=price]", "$9.5");
    await submit(form);
    await flush();
    expect(server.callsTo("PATCH", "/admin/items/2")[0]!.body).toEqual({
      name: "Wine",
      category: "bar",
      priceCents: 950,
      saleUnit: "glass",
      purchaseUnit: "bottle",
      unitsPerPurchase: 5,
      startingQty: 13,
      endingCount: null,
      active: true,
      sortOrder: 20,
    });
    expect(root.querySelector("[role=status]")!.textContent).toBe("Saved Wine");
    expect(server.callsTo("GET", "/admin/report")).toHaveLength(2);
  });

  it("adds a new item", async () => {
    server.on("POST /admin/items", { status: 201, body: { item: wine } });
    await started();
    const form = card("new");
    setValue(form, "[name=name]", "Champagne");
    setValue(form, "[name=category]", "bar");
    setValue(form, "[name=price]", "9");
    setValue(form, "[name=unitsPerPurchase]", "6");
    setValue(form, "[name=endingCount]", "1");
    await submit(form);
    await flush();
    expect(server.callsTo("POST", "/admin/items")[0]!.body).toMatchObject({
      name: "Champagne",
      priceCents: 900,
      unitsPerPurchase: 6,
      endingCount: 1,
      active: true,
    });
  });

  it("validates the form before sending", async () => {
    await started();
    const form = card("new");
    setValue(form, "[name=price]", "abc");
    await submit(form);
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Price must be a dollar amount like 8 or 8.50");
    expect(server.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("shows server errors such as duplicate names, keeping unsaved edits", async () => {
    server.fail("PATCH /admin/items/2", 409, 'An item named "Wine" already exists');
    await started();
    setValue(card("Wine"), "[name=startingQty]", "99");
    card("Wine").querySelector<HTMLInputElement>("[name=active]")!.checked = false;
    await submit(card("Wine"));
    await flush();
    expect(root.querySelector("[role=alert]")!.textContent).toBe('An item named "Wine" already exists');
    expect(card("Wine").querySelector<HTMLInputElement>("[name=startingQty]")!.value).toBe("99");
    expect(card("Wine").querySelector<HTMLInputElement>("[name=active]")!.checked).toBe(false);
    // Other cards are untouched.
    expect(card("Retired").querySelector<HTMLInputElement>("[name=startingQty]")!.value).toBe("12");

    // Once the save succeeds the draft is dropped and server values show.
    server.on("PATCH /admin/items/2", { item: wine });
    await submit(card("Wine"));
    await flush();
    expect(card("Wine").querySelector<HTMLInputElement>("[name=startingQty]")!.value).toBe("12");
  });

  it("keeps typed values after a validation error", async () => {
    await started();
    setValue(card("new"), "[name=name]", "Cocoa");
    setValue(card("new"), "[name=price]", "free");
    await submit(card("new"));
    expect(card("new").querySelector<HTMLInputElement>("[name=name]")!.value).toBe("Cocoa");
  });

  it("returns to sign-in if the admin session expired", async () => {
    server.fail("PATCH /admin/items/2", 401, "Admin sign-in required");
    await started();
    await submit(card("Wine"));
    await flush();
    expect(root.querySelector("#admin-pin")).not.toBeNull();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Your admin session ended. Please sign in again.");
  });

  it("ignores actions while busy", async () => {
    let release!: () => void;
    server.on("PATCH /admin/items/2", () => new Promise((r) => (release = () => r({ body: { item: wine } }))));
    const app = await started();
    const form = card("Wine");
    const first = app.saveItem(2, form);
    await app.saveItem(2, form);
    await app.signOut();
    release();
    await first;
    expect(server.callsTo("PATCH", "/admin/items/2")).toHaveLength(1);
    expect(server.callsTo("DELETE", "/admin/session")).toHaveLength(0);
  });
});

describe("readItemForm", () => {
  function form(values: Record<string, string>, active = true): HTMLFormElement {
    const f = h("form");
    for (const [name, value] of Object.entries(values)) f.append(h("input", { name, value }));
    f.append(h("input", { name: "active", type: "checkbox", checked: active }));
    return f;
  }
  const valid = {
    name: "Tea",
    category: "hot",
    price: "2",
    saleUnit: "cup",
    purchaseUnit: "cup",
    unitsPerPurchase: "1",
    startingQty: "50",
    endingCount: "",
    sortOrder: "5",
  };

  it("parses a valid form", () => {
    expect(readItemForm(form(valid, false))).toEqual({
      name: "Tea",
      category: "hot",
      priceCents: 200,
      saleUnit: "cup",
      purchaseUnit: "cup",
      unitsPerPurchase: 1,
      startingQty: 50,
      endingCount: null,
      active: false,
      sortOrder: 5,
    });
  });

  it("rejects missing names and bad quantities", () => {
    expect(readItemForm(form({ ...valid, name: " " }))).toBe("Name is required");
    expect(readItemForm(form({ ...valid, startingQty: "-1" }))).toBe("Quantities must be zero or more");
    expect(readItemForm(form({ ...valid, endingCount: "abc" }))).toBe("Quantities must be zero or more");
  });
});

describe("voiding from admin", () => {
  it("voids after confirmation", async () => {
    server.on("POST /admin/sales/s1/void", { sale: sale({ voidedAt: "now" }) });
    await started();
    confirmAnswer = false;
    await click(byText(root, ".sales button", "Void"));
    expect(server.callsTo("POST", "/admin/sales/s1/void")).toHaveLength(0);
    confirmAnswer = true;
    await click(byText(root, ".sales button", "Void"));
    await flush();
    expect(server.callsTo("POST", "/admin/sales/s1/void")).toHaveLength(1);
    expect(root.querySelector("[role=status]")!.textContent).toBe("Sale voided");
  });
});
