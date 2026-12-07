import { beforeEach, describe, expect, it, vi } from "vitest";
import { CashierApp, stockLabel } from "../../src/client/cashier";
import type { MenuItem, Sale } from "../../src/shared/types";
import { byText, click, FakeServer, flush, setValue, submit } from "./fake-api";

const menu: MenuItem[] = [
  { id: 1, name: "Beer", category: "bar", priceCents: 600, saleUnit: "can", remainingUnits: 20, stock: "ok" },
  { id: 2, name: "Wine", category: "bar", priceCents: 800, saleUnit: "glass", remainingUnits: 1, stock: "low" },
  { id: 3, name: "Cookies", category: "snack", priceCents: 200, saleUnit: "cookie", remainingUnits: 0, stock: "out" },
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
let root: HTMLElement;
let confirmAnswer: boolean;
let uuids: string[];

function makeApp() {
  return new CashierApp(root, {
    api: server.client(),
    uuid: () => uuids.shift() ?? "uuid-x",
    confirm: () => confirmAnswer,
    flashMs: 40,
  });
}

function signedInServer(): FakeServer {
  return new FakeServer()
    .on("GET /config", { eventName: "Ice Gala", venmoHandle: "GalaBar" })
    .on("GET /session", { role: "cashier", name: "Sam" })
    .on("GET /items", { items: menu })
    .on("GET /sales/recent", { sales: [] });
}

async function started(): Promise<CashierApp> {
  const app = makeApp();
  await app.start();
  return app;
}

const total = () => root.querySelector("[data-testid=charge-total]")!.textContent;
const itemButton = (name: string) => root.querySelector<HTMLButtonElement>(`.item-btn[data-item="${name}"]`)!;
const recordButton = () => root.querySelector<HTMLButtonElement>(".cart-actions .btn-primary")!;

beforeEach(() => {
  document.body.innerHTML = '<div id="app"></div>';
  root = document.getElementById("app")!;
  server = signedInServer();
  confirmAnswer = true;
  uuids = ["uuid-1", "uuid-2", "uuid-3"];
});

describe("sign-in", () => {
  it("shows the sign-in form when there is no session", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    await started();
    expect(root.querySelector("h1")!.textContent).toBe("Ice Gala");
    expect(root.querySelector("#event-pin")).not.toBeNull();
    expect(root.querySelector(".alert")).toBeNull();
  });

  it("signs in and loads the register", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    server.on("POST /session", (body: { name: string }) => ({ body: { role: "cashier", name: body.name } }));
    await started();
    setValue(root, "#cashier-name", "  Sam ");
    setValue(root, "#event-pin", "2468");
    await submit(root.querySelector("form")!);
    expect(server.callsTo("POST", "/session")[0]!.body).toEqual({ name: "Sam", pin: "2468" });
    expect(root.querySelector(".topbar")!.textContent).toContain("Sam");
    expect(root.querySelectorAll(".item-btn")).toHaveLength(3);
  });

  it("shows a wrong-PIN error", async () => {
    server.fail("GET /session", 401, "Sign-in required");
    server.fail("POST /session", 401, "Incorrect event PIN");
    await started();
    setValue(root, "#cashier-name", "Jordan");
    await submit(root.querySelector("form")!);
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Incorrect event PIN");
    expect(root.querySelector("#event-pin")).not.toBeNull();
    // The typed name survives the re-render.
    expect(root.querySelector<HTMLInputElement>("#cashier-name")!.value).toBe("Jordan");
  });

  it("shows non-auth startup errors", async () => {
    server.fail("GET /config", 500, "Something went wrong");
    await started();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Something went wrong");
  });

  it("falls back to a generic message for non-Error failures", async () => {
    const api = server.client();
    api.get = () => Promise.reject("boom");
    await new CashierApp(root, { api, uuid: () => "u", confirm: () => true }).start();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Something went wrong");
  });
});

describe("ringing up a sale", () => {
  it("shows sections, prices and stock levels", async () => {
    await started();
    expect([...root.querySelectorAll(".menu-section h2")].map((h) => h.textContent)).toEqual(["Bar", "Snacks"]);
    expect(itemButton("Beer").textContent).toContain("$6.00 / can");
    expect(itemButton("Beer").textContent).toContain("20 cans left");
    expect(itemButton("Wine").className).toContain("stock-low");
    expect(itemButton("Wine").textContent).toContain("1 glass left");
    expect(itemButton("Cookies").textContent).toContain("Out of stock");
    expect(root.querySelector(".cart-empty")!.textContent).toBe("Tap items to start a sale");
    expect(total()).toBe("$0.00");
    expect(recordButton().disabled).toBe(true);
    expect(byText(root, ".charge-label", "Venmo").textContent).toBe("Charge via Venmo @GalaBar");
  });

  it("tallies taps into a running total and adjusts quantities", async () => {
    await started();
    await click(itemButton("Beer"));
    await click(itemButton("Beer"));
    await click(itemButton("Wine"));
    expect(total()).toBe("$20.00");
    expect(itemButton("Beer").querySelector(".item-qty")!.textContent).toBe("2");
    expect(itemButton("Beer").getAttribute("aria-label")).toContain("2 in sale");
    expect(root.querySelector('.cart-line[data-item="Beer"]')!.textContent).toContain("2 × Beer$12.00");

    await click(root.querySelector('[aria-label="Remove one Beer"]')!);
    expect(total()).toBe("$14.00");
    await click(root.querySelector('[aria-label="Add one Wine"]')!);
    expect(total()).toBe("$22.00");

    await click(byText(root, "button", "Clear"));
    expect(total()).toBe("$0.00");
  });

  it("records the sale, confirms it, and refreshes stock", async () => {
    let posted: any;
    server.on("POST /sales", (body: unknown) => {
      posted = body;
      return { status: 201, body: { sale: recordedSale(), duplicate: false } };
    });
    const app = await started();
    await click(itemButton("Beer"));
    await click(itemButton("Beer"));
    await click(itemButton("Wine"));
    await click(recordButton());
    await flush();
    expect(posted).toEqual({ id: "uuid-1", lines: [{ itemId: 1, qty: 2 }, { itemId: 2, qty: 1 }] });
    expect(root.querySelector("[role=status]")!.textContent).toBe("Sale recorded: $20.00");
    expect(total()).toBe("$0.00");
    expect(server.callsTo("GET", "/items")).toHaveLength(2);
    expect(app.state.pendingSaleId).toBeNull();

    await new Promise((r) => setTimeout(r, 60));
    expect(root.querySelector("[role=status]")).toBeNull();
  });

  it("keeps the confirmation up for 3 seconds by default", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    try {
      server.on("POST /sales", { sale: recordedSale() });
      const app = new CashierApp(root, { api: server.client(), uuid: () => "u", confirm: () => true });
      await app.start();
      app.addItem(menu[0]!);
      await app.recordSale();
      vi.advanceTimersByTime(2999);
      expect(app.state.flash).toBe("Sale recorded: $20.00");
      vi.advanceTimersByTime(1);
      expect(app.state.flash).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("does nothing when recording an empty sale", async () => {
    const app = await started();
    await app.recordSale();
    expect(server.callsTo("POST", "/sales")).toHaveLength(0);
  });

  it("reuses the sale id when retrying after a failure, and uses a new one if the sale changes", async () => {
    server.fail("POST /sales", 0 || 503, "Can't reach the server");
    const app = await started();
    await click(itemButton("Beer"));
    await click(recordButton());
    await flush();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Can't reach the server");
    expect(total()).toBe("$6.00"); // cart kept for retry
    await click(recordButton());
    await flush();
    expect(server.callsTo("POST", "/sales").map((c) => c.body.id)).toEqual(["uuid-1", "uuid-1"]);

    await click(itemButton("Wine"));
    expect(app.state.pendingSaleId).toBeNull();
    await click(recordButton());
    await flush();
    expect(server.callsTo("POST", "/sales").at(-1)!.body.id).toBe("uuid-2");
  });

  it("ignores a second tap while a sale is saving", async () => {
    let release!: () => void;
    server.on("POST /sales", () => new Promise((r) => (release = () => r({ status: 201, body: { sale: recordedSale() } }))));
    const app = await started();
    await click(itemButton("Beer"));
    const first = app.recordSale();
    expect(recordButton().textContent).toBe("Saving…");
    await app.recordSale();
    release();
    await first;
    expect(server.callsTo("POST", "/sales")).toHaveLength(1);
  });

  it("returns to sign-in when the session expires mid-shift", async () => {
    server.fail("POST /sales", 401, "Sign-in required");
    await started();
    await click(itemButton("Beer"));
    await click(recordButton());
    await flush();
    expect(root.querySelector("#event-pin")).not.toBeNull();
    expect(root.querySelector("[role=alert]")!.textContent).toBe("Your session ended. Please sign in again.");
  });

  it("drops items from the cart that are no longer sold", async () => {
    const app = await started();
    await click(itemButton("Wine"));
    server.on("GET /items", { items: [menu[0]] });
    await app.refresh();
    app.render();
    expect(total()).toBe("$0.00");
  });

  it("shows a hint when no items are configured", async () => {
    server.on("GET /items", { items: [] });
    await started();
    expect(root.textContent).toContain("No items are set up yet");
  });

  it("omits the Venmo handle when none is configured", async () => {
    server.on("GET /config", { eventName: "Ice Gala", venmoHandle: "" });
    await started();
    expect(root.querySelector(".charge-label")!.textContent).toBe("Charge via Venmo");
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

it("shows messages in the always-visible bottom panel", async () => {
  server.on("POST /sales", { sale: recordedSale() });
  const app = await started();
  app.addItem(menu[0]!);
  await app.recordSale();
  expect(root.querySelector(".cart [role=status]")!.textContent).toBe("Sale recorded: $20.00");
});

describe("recent sales and voids", () => {
  it("toggles the recent sales list", async () => {
    await started();
    await click(byText(root, "button", "Show my recent sales"));
    expect(root.textContent).toContain("No sales yet on this device.");
    await click(byText(root, "button", "Hide my recent sales"));
    expect(root.textContent).not.toContain("No sales yet");
  });

  it("voids a sale after confirmation", async () => {
    server.on("GET /sales/recent", { sales: [recordedSale(), recordedSale({ id: "sale-0", voidedAt: "x", voidedBy: "Sam" })] });
    server.on("POST /sales/sale-1/void", { sale: recordedSale({ voidedAt: "now" }) });
    await started();
    await click(byText(root, "button", "Show my recent sales"));
    expect(root.querySelectorAll(".recent-sale")).toHaveLength(2);
    expect(root.querySelector(".recent-sale.voided")!.textContent).toContain("Voided");
    expect(root.querySelector(".recent-sale")!.textContent).toContain("2 × Beer, 1 × Wine");

    confirmAnswer = false;
    await click(byText(root, ".recent-sale button", "Void"));
    expect(server.callsTo("POST", "/sales/sale-1/void")).toHaveLength(0);

    confirmAnswer = true;
    await click(byText(root, ".recent-sale button", "Void"));
    await flush();
    expect(server.callsTo("POST", "/sales/sale-1/void")).toHaveLength(1);
    expect(root.querySelector("[role=status]")!.textContent).toBe("Sale voided: $20.00");
  });
});

describe("sign out", () => {
  it("signs out immediately with an empty cart", async () => {
    server.on("DELETE /session", { ok: true });
    await started();
    await click(byText(root, "button", "Sign out"));
    await flush();
    expect(root.querySelector("#event-pin")).not.toBeNull();
  });

  it("asks before discarding an in-progress sale", async () => {
    server.on("DELETE /session", { ok: true });
    const confirmSpy = vi.fn(() => confirmAnswer);
    const app = new CashierApp(root, { api: server.client(), uuid: () => "u", confirm: confirmSpy });
    await app.start();
    await click(itemButton("Beer"));
    confirmAnswer = false;
    await click(byText(root, "button", "Sign out"));
    expect(server.callsTo("DELETE", "/session")).toHaveLength(0);
    confirmAnswer = true;
    await click(byText(root, "button", "Sign out"));
    await flush();
    expect(confirmSpy).toHaveBeenCalledTimes(2);
    expect(server.callsTo("DELETE", "/session")).toHaveLength(1);
    expect(app.state.session).toBeNull();
  });
});
