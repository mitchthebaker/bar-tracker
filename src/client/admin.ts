import { CATEGORIES, CATEGORY_LABELS, type Category } from "../shared/categories";
import { formatCents, parseDollarsToCents } from "../shared/money";
import { pluralUnit } from "../shared/units";
import type { AdminItem, PublicConfig, Report, Sale } from "../shared/types";
import { ApiClient, ApiError } from "./api";
import { h, replaceChildren } from "./dom";

export interface AdminDeps {
  api: ApiClient;
  confirm: (message: string) => boolean;
}

export interface ItemFormValues {
  name: string;
  category: Category;
  priceCents: number;
  saleUnit: string;
  purchaseUnit: string;
  unitsPerPurchase: number;
  startingQty: number;
  endingCount: number | null;
  active: boolean;
  sortOrder: number;
}

interface State {
  config: PublicConfig;
  signedIn: boolean;
  report: Report | null;
  sales: Sale[];
  busy: boolean;
  error: string | null;
  notice: string | null;
}

const EMPTY_ITEM: Omit<AdminItem, "id"> = {
  name: "",
  category: "bar",
  priceCents: 0,
  saleUnit: "glass",
  purchaseUnit: "bottle",
  unitsPerPurchase: 1,
  startingQty: 0,
  endingCount: null,
  active: true,
  sortOrder: 100,
  soldUnits: 0,
  revenueCents: 0,
  remainingUnits: 0,
  expectedRemaining: 0,
  variance: null,
};

/** Reads an item form; returns an error message instead when a field is invalid. */
export function readItemForm(form: HTMLFormElement): ItemFormValues | string {
  const field = (name: string) => (form.elements.namedItem(name) as HTMLInputElement).value.trim();
  const price = parseDollarsToCents(field("price"));
  if (price === null) return "Price must be a dollar amount like 8 or 8.50";
  const num = (name: string) => Number(field(name));
  const ending = field("endingCount");
  const values: ItemFormValues = {
    name: field("name"),
    category: field("category") as Category,
    priceCents: price,
    saleUnit: field("saleUnit"),
    purchaseUnit: field("purchaseUnit"),
    unitsPerPurchase: num("unitsPerPurchase"),
    startingQty: num("startingQty"),
    endingCount: ending === "" ? null : Number(ending),
    active: (form.elements.namedItem("active") as HTMLInputElement).checked,
    sortOrder: num("sortOrder"),
  };
  if (!values.name) return "Name is required";
  const numbers = [values.unitsPerPurchase, values.startingQty, values.sortOrder, values.endingCount ?? 0];
  if (numbers.some((n) => !Number.isFinite(n) || n < 0)) return "Quantities must be zero or more";
  return values;
}

type FormSnapshot = Record<string, string | boolean>;

/** Captures what's typed in a form so a re-render (e.g. after an error) doesn't lose edits. */
export function snapshotForm(form: HTMLFormElement): FormSnapshot {
  const snapshot: FormSnapshot = {};
  for (const el of Array.from(form.elements) as HTMLInputElement[]) {
    if (!el.name) continue;
    snapshot[el.name] = el.type === "checkbox" ? el.checked : el.value;
  }
  return snapshot;
}

export function restoreForm(form: HTMLFormElement, snapshot: FormSnapshot): void {
  for (const [name, value] of Object.entries(snapshot)) {
    const el = form.elements.namedItem(name) as HTMLInputElement;
    if (typeof value === "boolean") el.checked = value;
    else el.value = value;
  }
}

const fmtQty = (n: number | null) => (n === null ? "—" : String(Math.round(n * 100) / 100));

export class AdminApp {
  /** Unsaved edits per item form ("new" for the add form), cleared once saved. */
  private readonly drafts = new Map<string, FormSnapshot>();
  readonly state: State = {
    config: { eventName: "Gala Bar", venmoHandle: "" },
    signedIn: false,
    report: null,
    sales: [],
    busy: false,
    error: null,
    notice: null,
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: AdminDeps,
  ) {}

  async start(): Promise<void> {
    replaceChildren(this.root, h("p", { class: "loading" }, "Loading…"));
    try {
      this.state.config = await this.deps.api.get<PublicConfig>("/config");
      await this.deps.api.get("/admin/session");
      this.state.signedIn = true;
      await this.refresh();
    } catch (err) {
      this.handleError(err, true);
    }
    this.render();
  }

  async refresh(): Promise<void> {
    const [report, { sales }] = await Promise.all([
      this.deps.api.get<Report>("/admin/report"),
      this.deps.api.get<{ sales: Sale[] }>("/admin/sales"),
    ]);
    this.state.report = report;
    this.state.sales = sales;
  }

  private handleError(err: unknown, silentAuth = false): void {
    if (err instanceof ApiError && err.status === 401) {
      const wasSignedIn = this.state.signedIn;
      this.state.signedIn = false;
      if (wasSignedIn) this.state.error = "Your admin session ended. Please sign in again.";
      else this.state.error = silentAuth ? null : err.message; // e.g. wrong PIN
      return;
    }
    this.state.error = err instanceof Error ? err.message : "Something went wrong";
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.state.busy) return;
    this.state.busy = true;
    this.state.error = null;
    this.state.notice = null;
    this.render();
    try {
      await action();
    } catch (err) {
      this.handleError(err);
    } finally {
      this.state.busy = false;
      this.render();
    }
  }

  signIn(pin: string): Promise<void> {
    return this.run(async () => {
      await this.deps.api.post("/admin/session", { pin });
      this.state.signedIn = true;
      await this.refresh();
    });
  }

  signOut(): Promise<void> {
    return this.run(async () => {
      await this.deps.api.delete("/admin/session");
      this.state.signedIn = false;
      this.state.report = null;
      this.state.sales = [];
      this.drafts.clear();
    });
  }

  saveItem(id: number | null, form: HTMLFormElement): Promise<void> {
    if (this.state.busy) return Promise.resolve();
    const key = id === null ? "new" : `item-${id}`;
    this.drafts.set(key, snapshotForm(form));
    const values = readItemForm(form);
    if (typeof values === "string") {
      this.state.error = values;
      this.state.notice = null;
      this.render();
      return Promise.resolve();
    }
    return this.run(async () => {
      if (id === null) await this.deps.api.post("/admin/items", values);
      else await this.deps.api.patch(`/admin/items/${id}`, values);
      this.drafts.delete(key);
      await this.refresh();
      this.state.notice = `Saved ${values.name}`;
    });
  }

  voidSale(sale: Sale): Promise<void> {
    if (!this.deps.confirm(`Void ${sale.cashier}'s ${formatCents(sale.totalCents)} sale?`)) return Promise.resolve();
    return this.run(async () => {
      await this.deps.api.post(`/admin/sales/${encodeURIComponent(sale.id)}/void`);
      await this.refresh();
      this.state.notice = "Sale voided";
    });
  }

  // ---- Rendering --------------------------------------------------------

  render(): void {
    replaceChildren(this.root, this.state.signedIn ? this.renderDashboard() : this.renderSignIn());
  }

  private renderMessages(): Node {
    return h(
      "div",
      { class: "messages" },
      this.state.error && h("p", { class: "alert alert-error", role: "alert" }, this.state.error),
      this.state.notice && h("p", { class: "alert alert-success", role: "status" }, this.state.notice),
    );
  }

  private renderSignIn(): Node {
    const pin = h("input", { id: "admin-pin", name: "pin", type: "password", autocomplete: "off", required: true, maxlength: 64 });
    return h(
      "main",
      { class: "page page-signin" },
      h(
        "form",
        {
          class: "card signin",
          onsubmit: (e: Event) => {
            e.preventDefault();
            void this.signIn(pin.value);
          },
        },
        h("h1", {}, this.state.config.eventName),
        h("p", { class: "muted" }, "Organizer sign-in"),
        this.renderMessages(),
        h("label", { for: "admin-pin" }, "Admin PIN"),
        pin,
        h("button", { type: "submit", class: "btn btn-primary btn-xl", disabled: this.state.busy }, "Sign in"),
      ),
    );
  }

  private renderDashboard(): Node {
    const report = this.state.report!;
    return h(
      "div",
      { class: "admin" },
      h(
        "header",
        { class: "topbar" },
        h("div", {}, h("strong", {}, this.state.config.eventName), h("span", { class: "muted" }, " · Admin")),
        h(
          "nav",
          {},
          h("a", { href: "/", class: "btn btn-ghost" }, "Cashier screen"),
          h("button", { type: "button", class: "btn btn-ghost", onclick: () => void this.signOut() }, "Sign out"),
        ),
      ),
      h(
        "main",
        { class: "page page-admin" },
        this.renderMessages(),
        this.renderSummary(report),
        this.renderExports(),
        h("h2", {}, "Inventory"),
        h(
          "p",
          { class: "muted" },
          "Enter starting stock and the end-of-night count in purchase units (e.g. bottles). Sales are counted in sale units (e.g. glasses).",
        ),
        h("div", { class: "item-cards" }, ...report.items.map((item) => this.renderItemForm(item))),
        h("h2", {}, "Add an item"),
        this.renderItemForm(null),
        this.renderSales(),
      ),
    );
  }

  private renderSummary(report: Report): Node {
    const stat = (label: string, value: string) =>
      h("div", { class: "stat" }, h("span", { class: "stat-label" }, label), h("span", { class: "stat-value" }, value));
    return h(
      "section",
      { class: "summary" },
      h(
        "div",
        { class: "stats" },
        stat("Revenue", formatCents(report.totals.revenueCents)),
        stat("Sales", String(report.totals.salesCount)),
        stat("Items sold", String(report.totals.itemsSold)),
        stat("Voided", String(report.totals.voidedCount)),
      ),
      report.byCashier.length > 0 &&
        h(
          "table",
          { class: "table" },
          h("thead", {}, h("tr", {}, h("th", {}, "Cashier"), h("th", {}, "Sales"), h("th", {}, "Revenue"))),
          h(
            "tbody",
            {},
            ...report.byCashier.map((c) =>
              h("tr", {}, h("td", {}, c.cashier), h("td", {}, c.salesCount), h("td", {}, formatCents(c.revenueCents))),
            ),
          ),
        ),
    );
  }

  private renderExports(): Node {
    const link = (href: string, label: string) => h("a", { href, class: "btn", download: true }, label);
    return h(
      "section",
      { class: "exports" },
      h("h2", {}, "Export"),
      h(
        "div",
        { class: "export-links" },
        link("/api/admin/export.xlsx", "Download Excel (.xlsx)"),
        link("/api/admin/export/reconciliation.csv", "Reconciliation CSV"),
        link("/api/admin/export/sales.csv", "Sales CSV"),
        link("/api/admin/export/lines.csv", "Line items CSV"),
      ),
    );
  }

  private renderItemForm(item: AdminItem | null): Node {
    const v = item ?? { ...EMPTY_ITEM, id: 0 };
    const key = item ? `item-${item.id}` : "new";
    const input = (name: string, label: string, value: string | number, attrs: Record<string, string | number>) =>
      h(
        "label",
        { class: "field" },
        h("span", {}, label),
        h("input", { name, value: String(value), id: `${key}-${name}`, ...attrs }),
      );
    const form = h(
      "form",
      {
        class: `card item-card${item && !item.active ? " inactive" : ""}`,
        "data-item": item ? item.name : "new",
        onsubmit: (e: Event) => {
          e.preventDefault();
          void this.saveItem(item ? item.id : null, form);
        },
      },
      input("name", "Name", v.name, { required: "required", maxlength: 60 }),
      h(
        "label",
        { class: "field" },
        h("span", {}, "Category"),
        h(
          "select",
          { name: "category", id: `${key}-category` },
          ...CATEGORIES.map((cat) =>
            h("option", { value: cat, selected: cat === v.category }, CATEGORY_LABELS[cat]),
          ),
        ),
      ),
      input("price", "Price ($)", (v.priceCents / 100).toFixed(2), { inputmode: "decimal" }),
      input("saleUnit", "Sold per", v.saleUnit, { maxlength: 20 }),
      input("purchaseUnit", "Bought per", v.purchaseUnit, { maxlength: 20 }),
      input("unitsPerPurchase", "Sale units per purchase unit", v.unitsPerPurchase, { type: "number", min: 1, step: 1 }),
      input("startingQty", "Starting stock", v.startingQty, { type: "number", min: 0, step: "0.01" }),
      input("endingCount", "End-of-night count", v.endingCount ?? "", { type: "number", min: 0, step: "0.01", placeholder: "not counted" }),
      input("sortOrder", "Sort order", v.sortOrder, { type: "number", min: 0, step: 1 }),
      h(
        "label",
        { class: "field field-check" },
        h("input", { type: "checkbox", name: "active", id: `${key}-active`, checked: v.active }),
        h("span", {}, "Active (shown to cashiers)"),
      ),
      item &&
        h(
          "dl",
          { class: "item-stats" },
          h("dt", {}, "Sold"),
          h("dd", {}, `${item.soldUnits} ${pluralUnit(item.soldUnits, item.saleUnit)}`),
          h("dt", {}, "Expected left"),
          h("dd", {}, `${fmtQty(item.expectedRemaining)} ${pluralUnit(item.expectedRemaining, item.purchaseUnit)}`),
          h("dt", {}, "Variance"),
          h("dd", {}, fmtQty(item.variance)),
          h("dt", {}, "Revenue"),
          h("dd", {}, formatCents(item.revenueCents)),
        ),
      h("button", { type: "submit", class: "btn btn-primary", disabled: this.state.busy }, item ? "Save" : "Add item"),
    );
    const draft = this.drafts.get(key);
    if (draft) restoreForm(form, draft);
    return form;
  }

  private renderSales(): Node {
    return h(
      "section",
      { class: "sales" },
      h("h2", {}, "Latest sales"),
      this.state.sales.length === 0
        ? h("p", { class: "muted" }, "No sales yet.")
        : h(
            "table",
            { class: "table" },
            h(
              "thead",
              {},
              h("tr", {}, h("th", {}, "Time"), h("th", {}, "Cashier"), h("th", {}, "Items"), h("th", {}, "Total"), h("th", {}, "")),
            ),
            h(
              "tbody",
              {},
              ...this.state.sales.map((sale) =>
                h(
                  "tr",
                  { class: sale.voidedAt ? "voided" : "" },
                  h("td", {}, new Date(sale.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })),
                  h("td", {}, sale.cashier),
                  h("td", {}, sale.lines.map((l) => `${l.qty} × ${l.itemName}`).join(", ")),
                  h("td", {}, formatCents(sale.totalCents)),
                  h(
                    "td",
                    {},
                    sale.voidedAt
                      ? h("span", { class: "badge" }, `Voided by ${sale.voidedBy}`)
                      : h(
                          "button",
                          { type: "button", class: "btn btn-small btn-danger", onclick: () => void this.voidSale(sale) },
                          "Void",
                        ),
                  ),
                ),
              ),
            ),
          ),
    );
  }
}
