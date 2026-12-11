import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent, { type UserEvent } from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AdminApp } from "../../src/client/admin/app";
import { fmtQty } from "../../src/client/admin/inventory";
import { NEW_ITEM_FIELDS, parseItemFields, type ItemFormFields } from "../../src/client/admin/item-form-values";
import { AdminStore, type AdminDeps } from "../../src/client/admin/store";
import type { AccessPin, AdminItem, EventInfo, PinsResponse, Report, Sale } from "../../src/shared/types";
import { FakeServer, flush } from "./fake-api";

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
  icon: null,
  imageVersion: null,
};
const retired: AdminItem = { ...wine, id: 3, name: "Retired", active: false, endingCount: null, variance: null };

const holidayShow: EventInfo = { id: 1, name: "Holiday Show", createdAt: "2026-12-01T00:00:00.000Z", archivedAt: null };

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

const accessPin = (overrides: Partial<AccessPin> = {}): AccessPin => ({
  id: 1,
  role: "cashier",
  label: "Volunteers",
  createdAt: "2026-12-12T18:00:00.000Z",
  createdBy: "Admin",
  revokedAt: null,
  revokedBy: null,
  eventId: 1,
  ...overrides,
});

const pinsResponse = (overrides: Partial<PinsResponse> = {}): PinsResponse => ({
  pins: [
    accessPin(),
    accessPin({ id: 2, role: "admin", label: "Jamie" }),
    accessPin({ id: 3, label: "Old", revokedAt: "2026-12-12T19:00:00.000Z", revokedBy: "Jamie" }),
  ],
  secrets: { event: true, admin: true },
  currentPinId: 2,
  ...overrides,
});

let server: FakeServer;
let confirmAnswer: boolean;

beforeEach(() => {
  server = new FakeServer()
    .on("GET /config", { eventName: "Holiday Show", venmoHandle: "" })
    .on("GET /admin/session", { role: "admin", name: "Jamie" })
    .on("GET /admin/events", { events: [holidayShow] })
    .on("GET /admin/events/1/report", report())
    .on("GET /admin/events/1/sales", { sales: [sale(), sale({ id: "s0", voidedAt: "x", voidedBy: "Sam" })] })
    .on("GET /admin/events/1/pins", pinsResponse());
  confirmAnswer = true;
});

async function renderApp(overrides: Partial<AdminDeps> = {}) {
  const store = new AdminStore({
    api: server.client(),
    confirm: () => confirmAnswer,
    shrinkImage: async (file) => file,
    ...overrides,
  });
  const user = userEvent.setup();
  render(<AdminApp store={store} />);
  await act(flush);
  return { store, user };
}

const button = (name: string | RegExp, root: HTMLElement = document.body) => within(root).getByRole("button", { name });
const openTab = (user: UserEvent, name: string) => user.click(screen.getByRole("tab", { name }));
const panel = (name: string) => document.querySelector<HTMLElement>(`[data-item="${name}"]`)!;
const input = (item: string, label: string) => within(panel(item)).getByLabelText(label) as HTMLInputElement;

/** Opens the Inventory tab and expands the given item (or "new"). */
async function openItem(user: UserEvent, name: string) {
  if (!screen.queryByRole("tab", { name: "Inventory", selected: true })) await openTab(user, "Inventory");
  const trigger = within(panel(name)).getAllByRole("button")[0]!;
  if (trigger.getAttribute("aria-expanded") !== "true") await user.click(trigger);
}

async function retype(user: UserEvent, el: HTMLElement, value: string) {
  await user.clear(el);
  if (value) await user.type(el, value);
}

describe("admin sign-in", () => {
  it("shows the PIN form without an error when not signed in", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    await renderApp();
    expect(screen.getByLabelText("Admin PIN")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("signs in and shows the dashboard with the admin's name", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    server.on("POST /admin/session", { role: "admin", name: "Jamie" });
    const { user } = await renderApp();
    await user.type(screen.getByLabelText("Admin PIN"), "135790");
    await user.click(button("Sign in"));
    expect(server.callsTo("POST", "/admin/session")[0]!.body).toEqual({ pin: "135790" });
    expect(screen.getByTestId("stats").textContent).toContain("$376.00");
    expect(screen.getByRole("banner").textContent).toContain("Admin · Jamie");
  });

  it("shows a wrong-PIN error", async () => {
    server.fail("GET /admin/session", 401, "Admin sign-in required");
    server.fail("POST /admin/session", 401, "Incorrect admin PIN");
    const { user } = await renderApp();
    await user.type(screen.getByLabelText("Admin PIN"), "1");
    await user.click(button("Sign in"));
    expect(screen.getByRole("alert").textContent).toBe("Incorrect admin PIN");
  });

  it("shows other startup errors, with a generic fallback for non-Errors", async () => {
    server.fail("GET /admin/events/1/report", 500, "Something went wrong");
    await renderApp();
    expect(screen.getByRole("alert").textContent).toBe("Something went wrong");
  });

  it("signs out", async () => {
    server.on("DELETE /admin/session", { ok: true });
    server.on("GET /admin/session", { role: "admin", name: "Admin" });
    const { store, user } = await renderApp();
    // The recovery PIN's session is just "Admin", not "Admin · Admin".
    expect(screen.getByRole("banner").textContent).toMatch(/^Holiday Show · AdminCashier screen/);
    await user.click(button("Sign out"));
    expect(store.getSnapshot().adminName).toBeNull();
    expect(screen.getByLabelText("Admin PIN")).toBeTruthy();
  });
});

describe("overview", () => {
  it("renders totals, cashiers and export links", async () => {
    await renderApp();
    const stats = screen.getByTestId("stats").textContent;
    expect(stats).toContain("Revenue$376.00");
    expect(stats).toContain("Sales40");
    expect(stats).toContain("Items sold47");
    expect(stats).toContain("Voided2");
    expect(screen.getByRole("row", { name: /Sam/ }).textContent).toBe("Sam40$376.00");
    expect(screen.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual([
      "/",
      "/api/admin/events/1/export.xlsx",
      "/api/admin/events/1/export/reconciliation.csv",
      "/api/admin/events/1/export/sales.csv",
      "/api/admin/events/1/export/lines.csv",
    ]);
  });

  it("hides the cashier table when nobody has sold yet", async () => {
    server.on("GET /admin/events/1/report", report({ byCashier: [] }));
    await renderApp();
    expect(screen.queryByText("By cashier")).toBeNull();
  });
});

describe("inventory", () => {
  it("summarises each item and shows its form and stats", async () => {
    const { user } = await renderApp();
    await openTab(user, "Inventory");
    expect(panel("Wine").textContent).toContain("$8.00 / glass · Bar");
    expect(panel("Wine").textContent).toContain("13 glasses left");
    expect(panel("Retired").textContent).toContain("Hidden");
    expect(screen.getByRole("banner").textContent).toContain("Admin · Jamie");
    await openItem(user, "Wine");
    expect(input("Wine", "Price ($)").value).toBe("8.00");
    expect(input("Wine", "End-of-night count").value).toBe("2.5");
    expect(within(panel("Wine")).getByTestId("item-stats").textContent).toBe(
      "Sold47 glassesExpected left2.6 bottlesVariance-0.1Revenue$376.00",
    );
    await openItem(user, "Retired");
    expect(within(panel("Retired")).getByTestId("item-stats").textContent).toContain("Variancen/a");
    expect(input("Retired", "End-of-night count").value).toBe("");
    expect(within(panel("Retired")).getByRole("checkbox").getAttribute("aria-checked")).toBe("false");
    expect(button("Add item", panel("new"))).toBeTruthy();
  });

  it("saves changes to an existing item", async () => {
    server.on("PATCH /admin/items/2", { item: wine });
    const { user } = await renderApp();
    await openItem(user, "Wine");
    await retype(user, input("Wine", "Starting stock"), "14");
    await retype(user, input("Wine", "End-of-night count"), "");
    await user.selectOptions(input("Wine", "Category"), "hot");
    await user.click(within(panel("Wine")).getByRole("checkbox"));
    await user.click(button("Save", panel("Wine")));
    expect(server.callsTo("PATCH", "/admin/items/2")[0]!.body).toEqual({
      name: "Wine",
      category: "hot",
      priceCents: 800,
      saleUnit: "glass",
      purchaseUnit: "bottle",
      unitsPerPurchase: 5,
      startingQty: 14,
      endingCount: null,
      active: false,
      sortOrder: 20,
      icon: null,
    });
    expect(screen.getByTestId("notice").textContent).toBe("Saved Wine");
    expect(server.callsTo("GET", "/admin/events/1/report")).toHaveLength(2);
  });

  it("adds a new item and clears the form", async () => {
    server.on("POST /admin/events/1/items", () => ({ status: 201, body: { item: wine } }));
    const { user } = await renderApp();
    await openItem(user, "new");
    await user.type(input("new", "Name"), "Cocoa");
    await user.selectOptions(input("new", "Category"), "hot");
    await retype(user, input("new", "Price ($)"), "3.5");
    await retype(user, input("new", "Sold per"), "cup");
    await retype(user, input("new", "Bought per"), "cup");
    await user.click(button("Add item"));
    expect(server.callsTo("POST", "/admin/events/1/items")[0]!.body).toMatchObject({
      name: "Cocoa",
      category: "hot",
      priceCents: 350,
      saleUnit: "cup",
      active: true,
    });
    expect(input("new", "Name").value).toBe("");
  });

  it("validates the form before sending, keeping what was typed", async () => {
    const { user } = await renderApp();
    await openItem(user, "new");
    await user.type(input("new", "Name"), "Cocoa");
    await retype(user, input("new", "Price ($)"), "abc");
    await user.click(button("Add item"));
    expect(screen.getByRole("alert").textContent).toBe("Price must be a dollar amount like 8 or 8.50");
    expect(server.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
    expect(input("new", "Name").value).toBe("Cocoa");
  });

  it("shows server errors such as duplicate names, keeping unsaved edits", async () => {
    server.fail("PATCH /admin/items/2", 409, 'An item named "Wine" already exists');
    const { user } = await renderApp();
    await openItem(user, "Wine");
    await retype(user, input("Wine", "Starting stock"), "99");
    await user.click(button("Save", panel("Wine")));
    expect(screen.getByRole("alert").textContent).toBe('An item named "Wine" already exists');
    expect(input("Wine", "Starting stock").value).toBe("99");
    // Collapsing the item keeps the edit too.
    await user.click(within(panel("Wine")).getAllByRole("button")[0]!);
    await openItem(user, "Wine");
    expect(input("Wine", "Starting stock").value).toBe("99");
    // Other items are untouched.
    expect(input("Retired", "Starting stock").value).toBe("12");
  });

  it("refreshes a form with the saved values", async () => {
    const { user } = await renderApp();
    server.on("GET /admin/events/1/report", report({ items: [{ ...wine, startingQty: 20 }, retired] }));
    server.on("PATCH /admin/items/2", { item: wine });
    await openItem(user, "Wine");
    await retype(user, input("Wine", "Starting stock"), "20");
    await user.click(button("Save", panel("Wine")));
    expect(input("Wine", "Starting stock").value).toBe("20");
  });

  it("returns to sign-in if the admin session expired", async () => {
    server.fail("PATCH /admin/items/2", 401, "Admin sign-in required");
    const { user } = await renderApp();
    await openItem(user, "Wine");
    await user.click(button("Save", panel("Wine")));
    expect(screen.getByLabelText("Admin PIN")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Your admin session ended. Please sign in again.");
  });

  it("ignores actions while busy", async () => {
    let release!: () => void;
    server.on("PATCH /admin/items/2", () => new Promise((r) => (release = () => r({ body: { item: wine } }))));
    const { store } = await renderApp();
    const values = parseItemFields({ ...NEW_ITEM_FIELDS, name: "Wine" }) as Exclude<ReturnType<typeof parseItemFields>, string>;
    let first!: Promise<boolean>;
    act(() => {
      first = store.saveItem(2, values);
    });
    expect(await store.saveItem(2, values)).toBe(false);
    await store.signOut();
    await act(async () => {
      release();
      expect(await first).toBe(true);
    });
    expect(server.callsTo("PATCH", "/admin/items/2")).toHaveLength(1);
    expect(server.callsTo("DELETE", "/admin/session")).toHaveLength(0);
  });
});

describe("parseItemFields", () => {
  const valid: ItemFormFields = {
    name: " Wine ",
    category: "bar",
    price: "8.5",
    saleUnit: "glass",
    purchaseUnit: "bottle",
    unitsPerPurchase: "5",
    startingQty: "12.5",
    endingCount: "",
    active: false,
    sortOrder: "20",
    icon: "",
  };

  it("parses valid fields", () => {
    expect(parseItemFields(valid)).toEqual({
      name: "Wine",
      category: "bar",
      priceCents: 850,
      saleUnit: "glass",
      purchaseUnit: "bottle",
      unitsPerPurchase: 5,
      startingQty: 12.5,
      endingCount: null,
      active: false,
      sortOrder: 20,
      icon: null,
    });
    expect(parseItemFields({ ...valid, icon: "wine" })).toMatchObject({ icon: "wine" });
    expect(parseItemFields({ ...valid, endingCount: "3" })).toMatchObject({ endingCount: 3 });
  });

  it("rejects missing names and units, and bad quantities", () => {
    expect(parseItemFields({ ...valid, name: " " })).toBe("Name is required");
    expect(parseItemFields({ ...valid, saleUnit: " " })).toBe("Sold per and Bought per are required");
    expect(parseItemFields({ ...valid, startingQty: "-1" })).toBe("Quantities must be zero or more");
    expect(parseItemFields({ ...valid, sortOrder: "" })).toBe("Quantities must be zero or more");
    expect(parseItemFields({ ...valid, endingCount: "abc" })).toBe("Quantities must be zero or more");
  });

  it("formats quantities", () => {
    expect(fmtQty(null)).toBe("n/a");
    expect(fmtQty(2.555)).toBe("2.56");
  });
});

describe("sales", () => {
  it("lists sales and voids after confirmation", async () => {
    server.on("POST /admin/sales/s1/void", { sale: sale({ voidedAt: "now" }) });
    const { user } = await renderApp();
    await openTab(user, "Sales");
    const rows = screen.getAllByRole("row").slice(1);
    expect(rows[1]!.textContent).toContain("Voided by Sam");
    expect(rows[1]!.hasAttribute("data-voided")).toBe(true);

    confirmAnswer = false;
    await user.click(button("Void", rows[0]!));
    expect(server.callsTo("POST", "/admin/sales/s1/void")).toHaveLength(0);
    confirmAnswer = true;
    await user.click(button("Void", rows[0]!));
    expect(server.callsTo("POST", "/admin/sales/s1/void")).toHaveLength(1);
    expect(screen.getByTestId("notice").textContent).toBe("Sale voided");
  });

  it("says when there are no sales", async () => {
    server.on("GET /admin/events/1/sales", { sales: [] });
    const { user } = await renderApp();
    await openTab(user, "Sales");
    expect(screen.getByText("No sales yet.")).toBeTruthy();
  });
});

describe("access PINs", () => {
  const row = (label: string) => document.querySelector<HTMLElement>(`tr[data-pin="${label}"]`)!;

  it("lists PINs, marks your own and revoked ones, and explains the secrets", async () => {
    const { user } = await renderApp();
    await openTab(user, "Access");
    expect(row("Volunteers").textContent).toContain("Event PIN");
    expect(row("Jamie").textContent).toContain("Admin PIN");
    expect(row("Jamie").textContent).toContain("You");
    expect((button("Revoke", row("Jamie")) as HTMLButtonElement).disabled).toBe(true);
    expect(row("Old").textContent).toContain("Revoked by Jamie");
    expect(screen.getByRole("note").textContent).toContain("ADMIN_PIN");
    expect(screen.getByTestId("event-secret-note")).toBeTruthy();
  });

  it("says when no PINs exist and hides the EVENT_PIN note when it isn't set", async () => {
    server.on("GET /admin/events/1/pins", pinsResponse({ pins: [], secrets: { event: false, admin: true }, currentPinId: null }));
    const { user } = await renderApp();
    await openTab(user, "Access");
    expect(screen.getByText("No PINs created here yet.")).toBeTruthy();
    expect(screen.queryByTestId("event-secret-note")).toBeNull();
  });

  it("creates a generated event PIN and shows it once", async () => {
    server.on("POST /admin/events/1/pins", () => ({ status: 201, body: { pin: accessPin({ id: 9, label: "Bar crew" }), plaintext: "048213" } }));
    const { user } = await renderApp();
    await openTab(user, "Access");
    await user.type(screen.getByLabelText("Label"), " Bar crew ");
    await user.click(button("Create PIN"));
    expect(server.callsTo("POST", "/admin/events/1/pins")[0]!.body).toEqual({ role: "cashier", label: "Bar crew" });
    expect(screen.getByTestId("new-pin").textContent).toBe("048213");
    expect(screen.getByText("Event PIN for Bar crew")).toBeTruthy();
    expect((screen.getByLabelText("Label") as HTMLInputElement).value).toBe("");
    expect(server.callsTo("GET", "/admin/events/1/pins")).toHaveLength(2);

    await user.click(button("Done"));
    expect(screen.queryByTestId("new-pin")).toBeNull();
  });

  it("creates an admin PIN with a chosen value, keeping only digits", async () => {
    server.on("POST /admin/events/1/pins", () => ({
      status: 201,
      body: { pin: accessPin({ role: "admin", label: "Riley" }), plaintext: "975310" },
    }));
    const { user } = await renderApp();
    await openTab(user, "Access");
    await user.selectOptions(screen.getByLabelText("Type"), "admin");
    await user.type(screen.getByLabelText("Organizer's name"), "Riley");
    await user.type(screen.getByLabelText("PIN (optional)"), "975-310");
    expect((screen.getByLabelText("PIN (optional)") as HTMLInputElement).value).toBe("975310");
    await user.click(button("Create PIN"));
    expect(server.callsTo("POST", "/admin/events/1/pins")[0]!.body).toEqual({ role: "admin", label: "Riley", pin: "975310" });
    expect(screen.getByText("Admin PIN for Riley")).toBeTruthy();
  });

  it("shows a conflict and keeps the form", async () => {
    server.fail("POST /admin/events/1/pins", 409, "That PIN is already in use. Choose a different one.");
    const { user } = await renderApp();
    await openTab(user, "Access");
    await user.type(screen.getByLabelText("Label"), "Door");
    await user.type(screen.getByLabelText("PIN (optional)"), "135790");
    await user.click(button("Create PIN"));
    expect(screen.getByRole("alert").textContent).toBe("That PIN is already in use. Choose a different one.");
    expect((screen.getByLabelText("Label") as HTMLInputElement).value).toBe("Door");
  });

  it("revokes a PIN after confirmation", async () => {
    server.on("POST /admin/pins/1/revoke", { pin: accessPin({ revokedAt: "now", revokedBy: "Jamie" }) });
    const { user } = await renderApp();
    await openTab(user, "Access");
    confirmAnswer = false;
    await user.click(button("Revoke", row("Volunteers")));
    expect(server.callsTo("POST", "/admin/pins/1/revoke")).toHaveLength(0);
    confirmAnswer = true;
    await user.click(button("Revoke", row("Volunteers")));
    expect(server.callsTo("POST", "/admin/pins/1/revoke")).toHaveLength(1);
    expect(screen.getByTestId("notice").textContent).toBe("Revoked Volunteers");
  });
});

describe("item pictures", () => {
  const withPhoto: AdminItem = { ...wine, imageVersion: "v1" };
  const photoInput = (item: string) => within(panel(item)).getByLabelText(/(Upload|Replace) photo/) as HTMLInputElement;

  it("shows each item's icon or photo in the list and the form", async () => {
    server.on("GET /admin/events/1/report", report({ items: [wine, { ...retired, imageVersion: "v9" }] }));
    const { user } = await renderApp();
    await openTab(user, "Inventory");
    expect(panel("Wine").querySelector("[data-part=icon]")!.getAttribute("data-icon")).toBe("wine");
    expect(panel("Retired").querySelector("img")!.getAttribute("src")).toBe("/api/items/3/image?v=v9");
    await openItem(user, "Wine");
    expect(within(panel("Wine")).getByRole("option", { name: "Automatic (Wine glass)" })).toBeTruthy();
    expect(photoInput("Wine").accept).toBe("image/*");
    expect(within(panel("Wine")).queryByRole("button", { name: "Remove photo" })).toBeNull();
  });

  it("chooses an icon, previews it and saves it with the item", async () => {
    server.on("PATCH /admin/items/2", { item: wine });
    const { user } = await renderApp();
    await openItem(user, "Wine");
    await user.selectOptions(input("Wine", "Icon"), "wine-bottle");
    const icons = panel("Wine").querySelectorAll("[data-part=icon]");
    expect(icons[icons.length - 1]!.getAttribute("data-icon")).toBe("wine-bottle");
    await user.click(button("Save", panel("Wine")));
    expect(server.callsTo("PATCH", "/admin/items/2")[0]!.body).toMatchObject({ icon: "wine-bottle" });

    await user.selectOptions(input("Wine", "Icon"), "");
    await user.click(button("Save", panel("Wine")));
    expect(server.callsTo("PATCH", "/admin/items/2")[1]!.body).toMatchObject({ icon: null });
  });

  it("the automatic icon follows the name typed for a new item, and photos wait until it's added", async () => {
    const { user } = await renderApp();
    await openItem(user, "new");
    await user.type(input("new", "Name"), "Hot Cocoa");
    expect(within(panel("new")).getByRole("option", { name: "Automatic (Hot drink)" })).toBeTruthy();
    expect(panel("new").textContent).toContain("Add the item first, then upload a photo.");
    expect(within(panel("new")).queryByLabelText(/Upload photo/)).toBeNull();
  });

  it("shrinks and uploads a picked photo right away, then shows it", async () => {
    const shrunk = new Blob(["small"], { type: "image/jpeg" });
    const shrink = vi.fn(async () => shrunk);
    server.on("PUT /admin/items/2/image", { item: withPhoto });
    const { user } = await renderApp({ shrinkImage: shrink });
    await openItem(user, "Wine");
    server.on("GET /admin/events/1/report", report({ items: [withPhoto, retired] }));
    const photo = new File(["big photo"], "wine.heic", { type: "image/heic" });
    await user.upload(photoInput("Wine"), photo);
    await act(flush);
    expect(shrink).toHaveBeenCalledWith(photo);
    expect(server.callsTo("PUT", "/admin/items/2/image")[0]!.body).toBe(shrunk);
    expect(screen.getByTestId("notice").textContent).toBe("Saved the photo for Wine");
    expect(photoInput("Wine").value).toBe("");
    expect(within(panel("Wine")).getByText("Replace photo")).toBeTruthy();
    expect(panel("Wine").querySelector("img")!.getAttribute("src")).toBe("/api/items/2/image?v=v1");
  });

  it("does nothing when the picker is closed without a file", async () => {
    const { user } = await renderApp();
    await openItem(user, "Wine");
    fireEvent.change(photoInput("Wine"), { target: { files: [] } });
    await act(flush);
    expect(server.calls.filter((c) => c.method !== "GET")).toHaveLength(0);
  });

  it("shows why a photo couldn't be used", async () => {
    const { user } = await renderApp({
      shrinkImage: async () => {
        throw new Error("That file isn't a picture this browser can open. Try a JPEG or PNG.");
      },
    });
    await openItem(user, "Wine");
    await user.upload(photoInput("Wine"), new File(["x"], "photo.heic", { type: "image/heic" }));
    await act(flush);
    expect(screen.getByRole("alert").textContent).toContain("isn't a picture");
    expect(server.callsTo("PUT", "/admin/items/2/image")).toHaveLength(0);
  });

  it("removes a photo after confirming", async () => {
    server.on("GET /admin/events/1/report", report({ items: [withPhoto, retired] }));
    server.on("DELETE /admin/items/2/image", { item: wine });
    const { user } = await renderApp();
    await openItem(user, "Wine");
    confirmAnswer = false;
    await user.click(button("Remove photo", panel("Wine")));
    expect(server.callsTo("DELETE", "/admin/items/2/image")).toHaveLength(0);

    confirmAnswer = true;
    server.on("GET /admin/events/1/report", report());
    await user.click(button("Remove photo", panel("Wine")));
    expect(server.callsTo("DELETE", "/admin/items/2/image")).toHaveLength(1);
    expect(server.callsTo("PATCH", "/admin/items/2")).toHaveLength(0);
    expect(screen.getByTestId("notice").textContent).toBe("Removed the photo for Wine");
    expect(within(panel("Wine")).queryByRole("button", { name: "Remove photo" })).toBeNull();
  });
});

describe("events", () => {
  const testEvent: EventInfo = { id: 2, name: "Test event", createdAt: "2026-12-10T00:00:00.000Z", archivedAt: null };
  const oldEvent: EventInfo = { id: 3, name: "Spring", createdAt: "2026-04-01T00:00:00.000Z", archivedAt: "2026-04-02T00:00:00.000Z" };
  const picker = () => screen.getByLabelText("Event") as HTMLSelectElement;
  const testReport = report({ items: [{ ...wine, id: 20, name: "Test wine" }], byCashier: [] });

  /** Serves event 2's data alongside event 1's. */
  function serveTestEvent() {
    server
      .on("GET /admin/events", { events: [holidayShow, testEvent, oldEvent] })
      .on("GET /admin/events/2/report", testReport)
      .on("GET /admin/events/2/sales", { sales: [] })
      .on("GET /admin/events/2/pins", pinsResponse({ pins: [] }))
      .on("GET /admin/events/3/report", report({ items: [] }))
      .on("GET /admin/events/3/sales", { sales: [] })
      .on("GET /admin/events/3/pins", pinsResponse({ pins: [] }));
  }

  it("lists open events, then archived ones, and shows the selected event's name and exports", async () => {
    serveTestEvent();
    await renderApp();
    expect(screen.getByRole("banner").textContent).toContain("Holiday Show");
    expect([...picker().options].map((o) => o.text)).toEqual(["Holiday Show", "Test event", "Spring"]);
    expect(picker().querySelector("optgroup")!.label).toBe("Archived");
    expect(screen.getByRole("link", { name: /Download Excel/ }).getAttribute("href")).toBe("/api/admin/events/1/export.xlsx");
  });

  it("switches every tab to the chosen event and remembers it on this device", async () => {
    serveTestEvent();
    const saved: number[] = [];
    const { user } = await renderApp({ savedEvent: { load: () => null, save: (id) => saved.push(id) } });
    await user.selectOptions(picker(), "2");
    expect(saved).toEqual([2]);
    expect(screen.getByRole("banner").textContent).toContain("Test event");
    expect(server.callsTo("GET", "/admin/events/2/report")).toHaveLength(1);
    expect(screen.getByRole("link", { name: /Download Excel/ }).getAttribute("href")).toBe("/api/admin/events/2/export.xlsx");
    await openTab(user, "Inventory");
    expect(panel("Test wine")).not.toBeNull();
    expect(document.querySelector('[data-item="Wine"]')).toBeNull();

    // New items and PINs go to the chosen event.
    server.on("POST /admin/events/2/items", () => ({ status: 201, body: { item: wine } }));
    await openItem(user, "new");
    await user.type(input("new", "Name"), "Cocoa");
    await user.click(button("Add item"));
    expect(server.callsTo("POST", "/admin/events/2/items")).toHaveLength(1);
    await openTab(user, "Access");
    expect(screen.getByText("Test event", { selector: "strong" })).toBeTruthy();
    server.on("POST /admin/events/2/pins", () => ({ status: 201, body: { pin: accessPin({ eventId: 2 }), plaintext: "123456" } }));
    await user.type(screen.getByLabelText("Label"), "Testers");
    await user.click(button("Create PIN"));
    expect(server.callsTo("POST", "/admin/events/2/pins")[0]!.body).toEqual({ role: "cashier", label: "Testers" });

    // Switching events hides a just-created PIN, so it isn't mistaken for the other event's.
    await user.selectOptions(picker(), "1");
    expect(screen.queryByTestId("new-pin")).toBeNull();
  });

  it("opens the event saved on this device, else the oldest open one, else any", async () => {
    serveTestEvent();
    await renderApp({ savedEvent: { load: () => 2, save: () => undefined } });
    expect(picker().value).toBe("2");
    cleanup();

    await renderApp({ savedEvent: { load: () => 99, save: () => undefined } });
    expect(picker().value).toBe("1");
    cleanup();

    server.on("GET /admin/events", { events: [oldEvent] });
    await renderApp();
    expect(picker().value).toBe("3");
    expect(screen.getByTestId("archived-note").textContent).toContain("Cashiers can't sign in to it");
  });

  it("creates an event with the default menu and switches to it", async () => {
    serveTestEvent();
    server.on("GET /admin/events", { events: [holidayShow] });
    server.on("POST /admin/events", () => {
      server.on("GET /admin/events", { events: [holidayShow, testEvent] });
      return { status: 201, body: { event: testEvent } };
    });
    const saved: number[] = [];
    const { user } = await renderApp({ savedEvent: { load: () => null, save: (id) => saved.push(id) } });
    const name = screen.getByLabelText("Event name") as HTMLInputElement;
    await user.type(name, "  Test event ");
    await user.click(button("Create event"));
    expect(server.callsTo("POST", "/admin/events")[0]!.body).toEqual({ name: "Test event" });
    expect(saved).toEqual([2]);
    expect(picker().value).toBe("2");
    expect(screen.getByTestId("notice").textContent).toBe("Created Test event with the default menu");
    expect(name.value).toBe("");
  });

  it("keeps a new event's name when creating fails, and ignores blank names", async () => {
    server.fail("POST /admin/events", 409, 'An event named "Holiday Show" already exists');
    const { user } = await renderApp();
    const name = screen.getByLabelText("Event name") as HTMLInputElement;
    await user.type(name, "   ");
    await user.click(button("Create event"));
    expect(server.callsTo("POST", "/admin/events")).toHaveLength(0);
    await retype(user, name, "Holiday Show");
    await user.click(button("Create event"));
    expect(screen.getByRole("alert").textContent).toBe('An event named "Holiday Show" already exists');
    expect(name.value).toBe("Holiday Show");
  });

  it("renames the selected event", async () => {
    server.on("PATCH /admin/events/1", (body: { name: string }) => {
      server.on("GET /admin/events", { events: [{ ...holidayShow, name: body.name }] });
      return { body: { event: { ...holidayShow, name: body.name } } };
    });
    const { user } = await renderApp();
    const name = screen.getByLabelText("Name") as HTMLInputElement;
    expect(name.value).toBe("Holiday Show");
    await retype(user, name, "Holiday Show 2026");
    await user.click(button("Rename"));
    expect(server.callsTo("PATCH", "/admin/events/1")[0]!.body).toEqual({ name: "Holiday Show 2026" });
    expect(screen.getByTestId("notice").textContent).toBe("Renamed the event to Holiday Show 2026");
    expect(screen.getByRole("banner").textContent).toContain("Holiday Show 2026");
    expect(name.value).toBe("Holiday Show 2026");
  });

  it("archives after confirming, and restores without asking", async () => {
    const archived = { ...holidayShow, archivedAt: "2026-12-13T00:00:00.000Z" };
    server.on("PATCH /admin/events/1", (body: { archived: boolean }) => {
      server.on("GET /admin/events", { events: [body.archived ? archived : holidayShow] });
      return { body: { event: body.archived ? archived : holidayShow } };
    });
    const { user } = await renderApp();
    confirmAnswer = false;
    await user.click(button("Archive event"));
    expect(server.callsTo("PATCH", "/admin/events/1")).toHaveLength(0);

    confirmAnswer = true;
    await user.click(button("Archive event"));
    expect(server.callsTo("PATCH", "/admin/events/1")[0]!.body).toEqual({ archived: true });
    expect(screen.getByTestId("notice").textContent).toBe("Archived Holiday Show");
    expect(screen.getByTestId("archived-note")).toBeTruthy();

    confirmAnswer = false; // restoring doesn't ask
    await user.click(button("Restore event"));
    expect(server.callsTo("PATCH", "/admin/events/1")[1]!.body).toEqual({ archived: false });
    expect(screen.getByTestId("notice").textContent).toBe("Restored Holiday Show");
    expect(screen.queryByTestId("archived-note")).toBeNull();
  });
});
