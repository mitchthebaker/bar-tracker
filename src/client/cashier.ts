import { CATEGORIES, CATEGORY_LABELS } from "../shared/categories";
import { formatCents } from "../shared/money";
import { pluralUnit } from "../shared/units";
import type { MenuItem, PublicConfig, Sale, SessionInfo } from "../shared/types";
import { ApiClient, ApiError } from "./api";
import { Cart } from "./cart";
import { h, replaceChildren } from "./dom";

export interface CashierDeps {
  api: ApiClient;
  uuid: () => string;
  confirm: (message: string) => boolean;
  /** How long the "sale recorded" banner stays up. */
  flashMs?: number;
}

/** "1 glass left", "5 glasses left", "3 cans left"; units like "each" are left out. */
export function stockLabel(count: number, unit: string): string {
  if (/^each$/i.test(unit)) return `${count} left`;
  return `${count} ${pluralUnit(count, unit)} left`;
}

interface State {
  config: PublicConfig;
  session: SessionInfo | null;
  items: MenuItem[];
  recent: Sale[];
  showRecent: boolean;
  busy: boolean;
  error: string | null;
  flash: string | null;
  /** Reused until the sale succeeds, so a retry can't record it twice. */
  pendingSaleId: string | null;
  /** Kept so a wrong PIN doesn't wipe the name the cashier typed. */
  draftName: string;
}

export class CashierApp {
  private readonly cart = new Cart();
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  readonly state: State = {
    config: { eventName: "Gala Bar", venmoHandle: "" },
    session: null,
    items: [],
    recent: [],
    showRecent: false,
    busy: false,
    error: null,
    flash: null,
    pendingSaleId: null,
    draftName: "",
  };

  constructor(
    private readonly root: HTMLElement,
    private readonly deps: CashierDeps,
  ) {}

  async start(): Promise<void> {
    replaceChildren(this.root, h("p", { class: "loading" }, "Loading…"));
    try {
      this.state.config = await this.deps.api.get<PublicConfig>("/config");
      this.state.session = await this.deps.api.get<SessionInfo>("/session");
      await this.refresh();
    } catch (err) {
      this.handleError(err, { silentAuth: true });
    }
    this.render();
  }

  /** Reloads stock counts and recent sales (e.g. when the tab regains focus). */
  async refresh(): Promise<void> {
    const [{ items }, { sales }] = await Promise.all([
      this.deps.api.get<{ items: MenuItem[] }>("/items"),
      this.deps.api.get<{ sales: Sale[] }>("/sales/recent"),
    ]);
    this.state.items = items;
    this.state.recent = sales;
    this.cart.sync(items);
  }

  private handleError(err: unknown, opts: { silentAuth?: boolean } = {}): void {
    if (err instanceof ApiError && err.status === 401) {
      const hadSession = this.state.session !== null;
      this.state.session = null;
      if (hadSession) this.state.error = "Your session ended. Please sign in again.";
      else this.state.error = opts.silentAuth ? null : err.message; // e.g. wrong PIN
      return;
    }
    this.state.error = err instanceof Error ? err.message : "Something went wrong";
  }

  private async run(action: () => Promise<void>): Promise<void> {
    if (this.state.busy) return;
    this.state.busy = true;
    this.state.error = null;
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

  signIn(name: string, pin: string): Promise<void> {
    this.state.draftName = name;
    return this.run(async () => {
      this.state.session = await this.deps.api.post<SessionInfo>("/session", { name, pin });
      await this.refresh();
    });
  }

  signOut(): Promise<void> {
    if (!this.cart.isEmpty && !this.deps.confirm("Discard the current sale and sign out?")) {
      return Promise.resolve();
    }
    return this.run(async () => {
      await this.deps.api.delete("/session");
      this.cart.clear();
      this.state.pendingSaleId = null;
      this.state.session = null;
      this.state.recent = [];
    });
  }

  addItem(item: MenuItem): void {
    this.cart.add(item);
    this.state.pendingSaleId = null; // the sale changed, so it's a new sale
    this.render();
  }

  removeItem(itemId: number): void {
    this.cart.remove(itemId);
    this.state.pendingSaleId = null;
    this.render();
  }

  clearCart(): void {
    this.cart.clear();
    this.state.pendingSaleId = null;
    this.render();
  }

  recordSale(): Promise<void> {
    if (this.cart.isEmpty) return Promise.resolve();
    this.state.pendingSaleId ??= this.deps.uuid();
    const payload = { id: this.state.pendingSaleId, lines: this.cart.toPayload() };
    return this.run(async () => {
      const { sale } = await this.deps.api.post<{ sale: Sale }>("/sales", payload);
      this.cart.clear();
      this.state.pendingSaleId = null;
      this.showFlash(`Sale recorded: ${formatCents(sale.totalCents)}`);
      await this.refresh();
    });
  }

  voidSale(sale: Sale): Promise<void> {
    if (!this.deps.confirm(`Void the ${formatCents(sale.totalCents)} sale? This can't be undone.`)) {
      return Promise.resolve();
    }
    return this.run(async () => {
      await this.deps.api.post(`/sales/${encodeURIComponent(sale.id)}/void`);
      this.showFlash(`Sale voided: ${formatCents(sale.totalCents)}`);
      await this.refresh();
    });
  }

  toggleRecent(): void {
    this.state.showRecent = !this.state.showRecent;
    this.render();
  }

  private showFlash(message: string): void {
    this.state.flash = message;
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => {
      this.state.flash = null;
      this.render();
    }, this.deps.flashMs ?? 3000);
  }

  // ---- Rendering --------------------------------------------------------

  render(): void {
    replaceChildren(this.root, this.state.session ? this.renderRegister() : this.renderSignIn());
  }

  private renderMessages(): Node {
    return h(
      "div",
      { class: "messages" },
      this.state.error && h("p", { class: "alert alert-error", role: "alert" }, this.state.error),
      this.state.flash && h("p", { class: "alert alert-success", role: "status" }, this.state.flash),
    );
  }

  private renderSignIn(): Node {
    const nameInput = h("input", {
      id: "cashier-name",
      name: "name",
      autocomplete: "name",
      required: true,
      maxlength: 40,
      placeholder: "e.g. Sam",
      value: this.state.draftName,
    });
    const pinInput = h("input", {
      id: "event-pin",
      name: "pin",
      type: "password",
      inputmode: "numeric",
      autocomplete: "off",
      required: true,
      maxlength: 64,
    });
    const form = h(
      "form",
      {
        class: "card signin",
        onsubmit: (e: Event) => {
          e.preventDefault();
          void this.signIn(nameInput.value.trim(), pinInput.value);
        },
      },
      h("h1", {}, this.state.config.eventName),
      h("p", { class: "muted" }, "Cashier sign-in"),
      this.renderMessages(),
      h("label", { for: "cashier-name" }, "Your name"),
      nameInput,
      h("label", { for: "event-pin" }, "Event PIN"),
      pinInput,
      h("button", { type: "submit", class: "btn btn-primary btn-xl", disabled: this.state.busy }, "Start selling"),
    );
    return h("main", { class: "page page-signin" }, form);
  }

  private renderRegister(): Node {
    return h(
      "div",
      { class: "register" },
      h(
        "header",
        { class: "topbar" },
        h("div", {}, h("strong", {}, this.state.config.eventName), h("span", { class: "muted" }, ` · ${this.state.session!.name}`)),
        h(
          "button",
          { type: "button", class: "btn btn-ghost", onclick: () => void this.signOut(), disabled: this.state.busy },
          "Sign out",
        ),
      ),
      h("main", { class: "page page-register" }, this.renderMenu(), this.renderRecent()),
      this.renderCart(),
    );
  }

  private renderMenu(): Node {
    if (this.state.items.length === 0) {
      return h("p", { class: "muted" }, "No items are set up yet. Ask an organizer to add them on the admin page.");
    }
    return h(
      "div",
      { class: "menu" },
      ...CATEGORIES.map((category) => {
        const items = this.state.items.filter((i) => i.category === category);
        if (items.length === 0) return null;
        return h(
          "section",
          { class: "menu-section" },
          h("h2", {}, CATEGORY_LABELS[category]),
          h("div", { class: "item-grid" }, ...items.map((item) => this.renderItemButton(item))),
        );
      }),
    );
  }

  private renderItemButton(item: MenuItem): Node {
    const qty = this.cart.qtyOf(item.id);
    const stockText = item.stock === "out" ? "Out of stock" : stockLabel(item.remainingUnits, item.saleUnit);
    return h(
      "button",
      {
        type: "button",
        class: `item-btn stock-${item.stock}${qty ? " in-cart" : ""}`,
        "data-item": item.name,
        "aria-label": `Add ${item.name}, ${formatCents(item.priceCents)} per ${item.saleUnit}${qty ? `, ${qty} in sale` : ""}`,
        onclick: () => this.addItem(item),
      },
      h("span", { class: "item-name" }, item.name),
      h("span", { class: "item-price" }, `${formatCents(item.priceCents)} / ${item.saleUnit}`),
      h("span", { class: "item-stock" }, stockText),
      qty ? h("span", { class: "item-qty", "aria-hidden": "true" }, qty) : null,
    );
  }

  private renderCart(): Node {
    const { venmoHandle } = this.state.config;
    const lines = this.cart.items;
    return h(
      "aside",
      { class: "cart", "aria-label": "Current sale" },
      // Messages live in the always-visible bottom panel so they're seen however far the menu is scrolled.
      this.renderMessages(),
      lines.length === 0
        ? h("p", { class: "muted cart-empty" }, "Tap items to start a sale")
        : h(
            "ul",
            { class: "cart-lines" },
            ...lines.map((line) =>
              h(
                "li",
                { class: "cart-line", "data-item": line.item.name },
                h("span", { class: "cart-line-name" }, `${line.qty} × ${line.item.name}`),
                h("span", { class: "cart-line-total" }, formatCents(line.item.priceCents * line.qty)),
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-small",
                    "aria-label": `Remove one ${line.item.name}`,
                    onclick: () => this.removeItem(line.item.id),
                  },
                  "−",
                ),
                h(
                  "button",
                  {
                    type: "button",
                    class: "btn btn-small",
                    "aria-label": `Add one ${line.item.name}`,
                    onclick: () => this.addItem(line.item),
                  },
                  "+",
                ),
              ),
            ),
          ),
      h(
        "div",
        { class: "charge" },
        h("span", { class: "charge-label" }, venmoHandle ? `Charge via Venmo @${venmoHandle}` : "Charge via Venmo"),
        h("output", { class: "charge-total", "data-testid": "charge-total" }, formatCents(this.cart.totalCents)),
      ),
      h(
        "div",
        { class: "cart-actions" },
        h(
          "button",
          {
            type: "button",
            class: "btn btn-ghost",
            onclick: () => this.clearCart(),
            disabled: this.cart.isEmpty || this.state.busy,
          },
          "Clear",
        ),
        h(
          "button",
          {
            type: "button",
            class: "btn btn-primary btn-xl",
            onclick: () => void this.recordSale(),
            disabled: this.cart.isEmpty || this.state.busy,
          },
          this.state.busy ? "Saving…" : "Paid — Record sale",
        ),
      ),
    );
  }

  private renderRecent(): Node {
    return h(
      "section",
      { class: "recent" },
      h(
        "button",
        { type: "button", class: "btn btn-ghost", "aria-expanded": String(this.state.showRecent), onclick: () => this.toggleRecent() },
        this.state.showRecent ? "Hide my recent sales" : "Show my recent sales",
      ),
      this.state.showRecent &&
        (this.state.recent.length === 0
          ? h("p", { class: "muted" }, "No sales yet on this device.")
          : h(
              "ul",
              { class: "recent-list" },
              ...this.state.recent.map((sale) =>
                h(
                  "li",
                  { class: `recent-sale${sale.voidedAt ? " voided" : ""}` },
                  h(
                    "span",
                    {},
                    `${new Date(sale.createdAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })} · `,
                    sale.lines.map((l) => `${l.qty} × ${l.itemName}`).join(", "),
                  ),
                  h("strong", {}, formatCents(sale.totalCents)),
                  sale.voidedAt
                    ? h("span", { class: "badge" }, "Voided")
                    : h(
                        "button",
                        {
                          type: "button",
                          class: "btn btn-small btn-danger",
                          onclick: () => void this.voidSale(sale),
                          disabled: this.state.busy,
                        },
                        "Void",
                      ),
                ),
              ),
            )),
    );
  }
}
