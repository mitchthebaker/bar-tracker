import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { CashierApp, stockLabel } from "../../src/client/cashier/app";
import { CashierStore, type CashierDeps } from "../../src/client/cashier/store";
import type { MenuItem, Sale } from "../../src/shared/types";
import { FakeServer, flush } from "./fake-api";

const pic = { icon: null, imageVersion: null };
const menu: MenuItem[] = [
  { id: 1, name: "Beer", category: "bar", priceCents: 600, saleUnit: "can", remainingUnits: 20, stock: "ok", ...pic },
  { id: 2, name: "Wine", category: "bar", priceCents: 800, saleUnit: "glass", remainingUnits: 1, stock: "low", ...pic },
  { id: 3, name: "Cookies", category: "snack", priceCents: 200, saleUnit: "cookie", remainingUnits: 0, stock: "out", ...pic },
];

const recordedSale = (overrides: Partial<Sale> = {}): Sale => ({
  id: "sale-1",
  cashier: "Sam",
  totalCents: 2000,
  itemCount: 3,
  createdAt: "2026-12-12T20:00:00.000Z",
  voidedAt: null,
  voidedBy: null,
  lines: [
    { itemId: 1, itemName: "Beer", qty: 2, unitPriceCents: 600, lineTotalCents: 1200 },
    { itemId: 2, itemName: "Wine", qty: 1, unitPriceCents: 800, lineTotalCents: 800 },
  ],
  ...overrides,
});

let server: FakeServer;
let confirmAnswer: boolean;
let uuids: string[];

function makeStore(overrides: Partial<CashierDeps> = {}): CashierStore {
  return new CashierStore({
    api: server.client(),
    uuid: () => uuids.shift() ?? "uuid-x",
    confirm: () => confirmAnswer,
    flashMs: 40,
    ...overrides,
  });
}

/** Renders the app and waits for start() to finish loading. */
async function renderApp(store = makeStore()) {
  const user = userEvent.setup();
  render(<CashierApp store={store} />);
  await act(flush);
  return { store, user };
}

const total = () => screen.getByTestId("charge-total").textContent;
const tile = (name: string) => document.querySelector<HTMLButtonElement>(`button[data-item="${name}"]`)!;
const recordButton = () => screen.getByTestId("record-sale") as HTMLButtonElement;
const button = (name: string | RegExp) => screen.getByRole("button", { name });

beforeEach(() => {
  server = new FakeServer()
    .on("GET /config", { eventName: "Holiday Show", venmoHandle: "HolidayBar" })
    .on("GET /session", { role: "cashier", name: "Sam" })
    .on("GET /items", { items: menu })
    .on("GET /sales/recent", { sales: [] });
  confirmAnswer = true;
  uuids = ["uuid-1", "uuid-2", "uuid-3"];
});

describe("sign-in", () => {
  it("shows a loading message, then the sign-in form when there is no session", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    render(<CashierApp store={makeStore()} />);
    expect(screen.getByText("Loading…")).toBeTruthy();
    await act(flush);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Holiday Show");
    expect(screen.getByLabelText("Event PIN")).toBeTruthy();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("signs in and loads the register", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    server.on("POST /session", (body: { name: string }) => ({ body: { role: "cashier", name: body.name } }));
    const { user } = await renderApp();
    await user.type(screen.getByLabelText("Your name"), "  Sam ");
    await user.type(screen.getByLabelText("Event PIN"), "2468");
    await user.click(button("Start selling"));
    expect(server.callsTo("POST", "/session")[0]!.body).toEqual({ name: "Sam", pin: "2468" });
    expect(screen.getByRole("banner").textContent).toContain("Sam");
    expect(document.querySelectorAll("button[data-item]")).toHaveLength(3);
  });

  it("shows a wrong-PIN error and keeps what was typed", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    server.fail("POST /session", 401, "Incorrect event PIN");
    const { user } = await renderApp();
    await user.type(screen.getByLabelText("Your name"), "Jordan");
    await user.type(screen.getByLabelText("Event PIN"), "0000");
    await user.click(button("Start selling"));
    expect(screen.getByRole("alert").textContent).toBe("Incorrect event PIN");
    expect((screen.getByLabelText("Your name") as HTMLInputElement).value).toBe("Jordan");
  });

  it("shows non-auth startup errors", async () => {
    server.fail("GET /config", 500, "Something went wrong");
    await renderApp();
    expect(screen.getByRole("alert").textContent).toBe("Something went wrong");
  });

  it("falls back to a generic message for non-Error failures", async () => {
    const api = server.client();
    api.get = () => Promise.reject("boom");
    await renderApp(makeStore({ api }));
    expect(screen.getByRole("alert").textContent).toBe("Something went wrong");
  });
});

describe("ringing up a sale", () => {
  it("shows sections, prices and stock levels", async () => {
    await renderApp();
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Bar", "Snacks"]);
    expect(tile("Beer").textContent).toContain("$6.00 / can");
    expect(tile("Beer").textContent).toContain("20 cans left");
    expect(tile("Wine").dataset.stock).toBe("low");
    expect(tile("Wine").textContent).toContain("1 glass left");
    expect(tile("Cookies").textContent).toContain("Out of stock");
    expect(screen.getByText("Tap items to start a sale")).toBeTruthy();
    expect(total()).toBe("$0.00");
    expect(recordButton().disabled).toBe(true);
    expect(screen.getByText("Charge via Venmo @HolidayBar")).toBeTruthy();
  });

  it("tallies taps into a running total and adjusts quantities", async () => {
    const { user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(tile("Beer"));
    await user.click(tile("Wine"));
    expect(total()).toBe("$20.00");
    expect(tile("Beer").querySelector("[data-part=qty]")!.textContent).toBe("2");
    expect(tile("Beer").getAttribute("aria-label")).toContain("2 in sale");
    expect(document.querySelector('[data-cart-item="Beer"]')!.textContent).toContain("2 × Beer$12.00");

    await user.click(button("Remove one Beer"));
    expect(total()).toBe("$14.00");
    await user.click(button("Add one Wine"));
    expect(total()).toBe("$22.00");

    await user.click(button("Clear"));
    expect(total()).toBe("$0.00");
  });

  it("collapses a sale with more than two different items to a summary, and expands it on request", async () => {
    server.on("POST /sales", () => ({ status: 201, body: { sale: recordedSale() } }));
    const { user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(tile("Wine"));
    expect(screen.queryByRole("button", { name: /items/ })).toBeNull();
    expect(document.querySelectorAll("[data-cart-item]")).toHaveLength(2);

    await user.click(tile("Cookies"));
    await user.click(tile("Beer"));
    const summary = screen.getByRole("button", { name: /^4 items/ });
    expect(summary.textContent).toBe("4 itemsBeer, Wine, CookiesEdit");
    expect(summary.getAttribute("aria-expanded")).toBe("false");
    expect(document.querySelectorAll("[data-cart-item]")).toHaveLength(0);
    expect(total()).toBe("$22.00");

    await user.click(summary);
    expect(summary.getAttribute("aria-expanded")).toBe("true");
    expect(summary.textContent).toBe("4 itemsHide");
    expect(document.querySelectorAll("[data-cart-item]")).toHaveLength(3);
    await user.click(summary);
    expect(document.querySelectorAll("[data-cart-item]")).toHaveLength(0);

    // Expanded state doesn't carry over to the next sale.
    await user.click(summary);
    await user.click(recordButton());
    for (const name of ["Beer", "Wine", "Cookies"]) await user.click(tile(name));
    expect(screen.getByRole("button", { name: /^3 items/ }).getAttribute("aria-expanded")).toBe("false");
  });

  it("records the sale, confirms it, and refreshes stock", async () => {
    let posted: unknown;
    server.on("POST /sales", (body: unknown) => {
      posted = body;
      return { status: 201, body: { sale: recordedSale(), duplicate: false } };
    });
    const { store, user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(tile("Beer"));
    await user.click(tile("Wine"));
    await user.click(recordButton());
    expect(posted).toEqual({ id: "uuid-1", lines: [{ itemId: 1, qty: 2 }, { itemId: 2, qty: 1 }] });
    expect(screen.getByTestId("notice").textContent).toBe("Sale recorded: $20.00");
    expect(total()).toBe("$0.00");
    expect(server.callsTo("GET", "/items")).toHaveLength(2);
    expect(store.pendingSaleId).toBeNull();

    await act(() => new Promise((r) => setTimeout(r, 60)));
    expect(screen.queryByTestId("notice")).toBeNull();
  });

  it("keeps the confirmation up for 3 seconds by default", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      server.on("POST /sales", { sale: recordedSale() });
      const store = makeStore({ flashMs: undefined });
      await store.start();
      store.addItem(menu[0]!);
      await store.recordSale();
      vi.advanceTimersByTime(2999);
      expect(store.getSnapshot().notice).toBe("Sale recorded: $20.00");
      vi.advanceTimersByTime(1);
      expect(store.getSnapshot().notice).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing when recording an empty sale", async () => {
    const store = makeStore();
    await store.start();
    await store.recordSale();
    expect(server.callsTo("POST", "/sales")).toHaveLength(0);
  });

  it("reuses the sale id when retrying after a failure, and uses a new one if the sale changes", async () => {
    server.fail("POST /sales", 503, "Can't reach the server");
    const { store, user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(recordButton());
    expect(screen.getByRole("alert").textContent).toBe("Can't reach the server");
    expect(total()).toBe("$6.00"); // cart kept for retry
    await user.click(recordButton());
    expect(server.callsTo("POST", "/sales").map((c) => c.body.id)).toEqual(["uuid-1", "uuid-1"]);

    await user.click(tile("Wine"));
    expect(store.pendingSaleId).toBeNull();
    await user.click(recordButton());
    expect(server.callsTo("POST", "/sales").at(-1)!.body.id).toBe("uuid-2");
  });

  it("ignores a second tap while a sale is saving", async () => {
    let release!: () => void;
    server.on("POST /sales", () => new Promise((r) => (release = () => r({ status: 201, body: { sale: recordedSale() } }))));
    const { store, user } = await renderApp();
    await user.click(tile("Beer"));
    let first!: Promise<void>;
    act(() => {
      first = store.recordSale();
    });
    expect(recordButton().textContent).toBe("Saving…");
    await store.recordSale();
    await act(async () => {
      release();
      await first;
    });
    expect(server.callsTo("POST", "/sales")).toHaveLength(1);
  });

  it("returns to sign-in when the session expires mid-shift", async () => {
    server.fail("POST /sales", 401, "Sign-in required");
    const { user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(recordButton());
    expect(screen.getByLabelText("Event PIN")).toBeTruthy();
    expect(screen.getByRole("alert").textContent).toBe("Your session ended. Please sign in again.");
  });

  it("drops items from the cart that are no longer sold", async () => {
    const { store, user } = await renderApp();
    await user.click(tile("Wine"));
    server.on("GET /items", { items: [menu[0]] });
    await act(() => store.refresh());
    expect(total()).toBe("$0.00");
  });

  it("shows a hint when no items are configured", async () => {
    server.on("GET /items", { items: [] });
    await renderApp();
    expect(screen.getByText(/No items are set up yet/)).toBeTruthy();
  });

  it("omits the Venmo handle when none is configured", async () => {
    server.on("GET /config", { eventName: "Holiday Show", venmoHandle: "" });
    await renderApp();
    expect(screen.getByText("Charge via Venmo")).toBeTruthy();
  });

  it("shows messages in the always-visible bottom panel", async () => {
    server.on("POST /sales", { sale: recordedSale() });
    const { user } = await renderApp();
    await user.click(tile("Beer"));
    await user.click(recordButton());
    const cart = screen.getByRole("complementary", { name: "Current sale" });
    expect(within(cart).getByTestId("notice").textContent).toBe("Sale recorded: $20.00");
  });
});

describe("refreshing when the phone comes back to the tab", () => {
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });

  it("reloads stock when visible and signed in, and ignores it otherwise", async () => {
    await renderApp();
    expect(server.callsTo("GET", "/items")).toHaveLength(1);
    setVisibility("hidden");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(server.callsTo("GET", "/items")).toHaveLength(1);
    setVisibility("visible");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await flush();
    });
    expect(server.callsTo("GET", "/items")).toHaveLength(2);

    // A failed background refresh is silent.
    server.fail("GET /items", 500, "nope");
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await flush();
    });
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("doesn't refresh when signed out", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    await renderApp();
    setVisibility("visible");
    await act(async () => void document.dispatchEvent(new Event("visibilitychange")));
    expect(server.callsTo("GET", "/items")).toHaveLength(0);
  });
});

describe("stockLabel", () => {
  it("pluralises sale units", () => {
    expect(stockLabel(1, "glass")).toBe("1 glass left");
    expect(stockLabel(5, "glass")).toBe("5 glasses left");
    expect(stockLabel(3, "can")).toBe("3 cans left");
    expect(stockLabel(2, "box")).toBe("2 boxes left");
    expect(stockLabel(4, "each")).toBe("4 left");
  });
});

describe("recent sales and voids", () => {
  it("toggles the recent sales list", async () => {
    const { user } = await renderApp();
    await user.click(button("Show my recent sales"));
    expect(screen.getByText("No sales yet on this device.")).toBeTruthy();
    await user.click(button("Hide my recent sales"));
    expect(screen.queryByText("No sales yet on this device.")).toBeNull();
  });

  it("voids a sale after confirmation", async () => {
    server.on("GET /sales/recent", { sales: [recordedSale(), recordedSale({ id: "sale-0", voidedAt: "x", voidedBy: "Sam" })] });
    server.on("POST /sales/sale-1/void", { sale: recordedSale({ voidedAt: "now" }) });
    const { user } = await renderApp();
    await user.click(button("Show my recent sales"));
    const rows = screen.getAllByTestId("recent-sale");
    expect(rows).toHaveLength(2);
    expect(rows[1]!.textContent).toContain("Voided");
    expect(rows[0]!.textContent).toContain("2 × Beer, 1 × Wine");

    confirmAnswer = false;
    await user.click(within(rows[0]!).getByRole("button", { name: "Void" }));
    expect(server.callsTo("POST", "/sales/sale-1/void")).toHaveLength(0);

    confirmAnswer = true;
    await user.click(within(rows[0]!).getByRole("button", { name: "Void" }));
    expect(server.callsTo("POST", "/sales/sale-1/void")).toHaveLength(1);
    expect(screen.getByTestId("notice").textContent).toBe("Sale voided: $20.00");
  });
});

describe("sign out", () => {
  it("signs out immediately with an empty cart", async () => {
    server.on("DELETE /session", { ok: true });
    const { user } = await renderApp();
    await user.click(button(/Sign out/));
    expect(screen.getByLabelText("Event PIN")).toBeTruthy();
  });

  it("asks before discarding an in-progress sale", async () => {
    server.on("DELETE /session", { ok: true });
    const confirm = vi.fn(() => confirmAnswer);
    const { store, user } = await renderApp(makeStore({ confirm }));
    await user.click(tile("Beer"));
    confirmAnswer = false;
    await user.click(button(/Sign out/));
    expect(server.callsTo("DELETE", "/session")).toHaveLength(0);
    confirmAnswer = true;
    await user.click(button(/Sign out/));
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(server.callsTo("DELETE", "/session")).toHaveLength(1);
    expect(store.getSnapshot().session).toBeNull();
  });
});

describe("item pictures", () => {
  it("shows each item's photo, or its icon when it has none", async () => {
    server.on("GET /items", { items: [{ ...menu[0]!, imageVersion: "v3" }, { ...menu[1]!, icon: "cocktail" }, menu[2]!] });
    await renderApp();
    expect(tile("Beer").querySelector("img")!.getAttribute("src")).toBe("/api/items/1/image?v=v3");
    expect(tile("Wine").querySelector("[data-part=icon]")!.getAttribute("data-icon")).toBe("cocktail");
    expect(tile("Cookies").querySelector("[data-part=icon]")!.getAttribute("data-icon")).toBe("cookie");
  });
});

describe("events", () => {
  it("shows the event the cashier signed in to, else the app's title", async () => {
    server.on("GET /session", { role: "cashier", name: "Sam", eventName: "Test event" });
    await renderApp();
    expect(screen.getByRole("banner").textContent).toContain("Test event");
    expect(screen.getByRole("banner").textContent).not.toContain("Holiday Show");
  });
});
