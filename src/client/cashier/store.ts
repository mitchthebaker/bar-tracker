import { formatCents } from "../../shared/money";
import type { MenuItem, PublicConfig, Sale, SessionInfo } from "../../shared/types";
import type { ApiClient, ApiError } from "../api";
import { Cart, type CartLine } from "../cart";
import { ActionStore, type ActionState } from "../lib/store";

export interface CashierDeps {
  api: ApiClient;
  uuid: () => string;
  confirm: (message: string) => boolean;
  /** How long the "sale recorded" banner stays up. */
  flashMs?: number;
}

export interface CashierState extends ActionState {
  loading: boolean;
  config: PublicConfig;
  session: SessionInfo | null;
  items: MenuItem[];
  recent: Sale[];
  showRecent: boolean;
  /** Whether a long sale's lines are expanded (see CART_LINES_SHOWN). */
  showLines: boolean;
  /** Snapshot of the cart for rendering. */
  lines: CartLine[];
  totalCents: number;
}

export class CashierStore extends ActionStore<CashierState> {
  private readonly cart = new Cart();
  private flashTimer: ReturnType<typeof setTimeout> | undefined;
  /** Reused until the sale succeeds, so a retry can't record it twice. */
  pendingSaleId: string | null = null;

  constructor(private readonly deps: CashierDeps) {
    super({
      loading: true,
      config: { eventName: "Bar Tracker", venmoHandle: "" },
      session: null,
      items: [],
      recent: [],
      showRecent: false,
      showLines: false,
      lines: [],
      totalCents: 0,
      busy: false,
      error: null,
      notice: null,
    });
  }

  async start(): Promise<void> {
    try {
      this.set({ config: await this.deps.api.get<PublicConfig>("/config") });
      this.set({ session: await this.deps.api.get<SessionInfo>("/session") });
      await this.refresh();
    } catch (err) {
      this.handleError(err, true);
    }
    this.set({ loading: false });
  }

  /** Reloads stock counts and recent sales (e.g. when the tab regains focus). */
  async refresh(): Promise<void> {
    const [{ items }, { sales }] = await Promise.all([
      this.deps.api.get<{ items: MenuItem[] }>("/items"),
      this.deps.api.get<{ sales: Sale[] }>("/sales/recent"),
    ]);
    this.cart.sync(items);
    this.set({ items, recent: sales });
    this.syncCart();
  }

  protected onUnauthorized(err: ApiError, silent: boolean): void {
    const hadSession = this.state.session !== null;
    // Wrong PIN on sign-in shows the server's message; an expired session explains itself.
    const error = hadSession ? "Your session ended. Please sign in again." : silent ? null : err.message;
    this.set({ session: null, error });
  }

  private syncCart(): void {
    this.set({
      lines: this.cart.items.map((l) => ({ ...l })),
      totalCents: this.cart.totalCents,
      // The next sale starts collapsed again.
      ...(this.cart.isEmpty ? { showLines: false } : {}),
    });
  }

  signIn(name: string, pin: string): Promise<boolean> {
    return this.run(async () => {
      this.set({ session: await this.deps.api.post<SessionInfo>("/session", { name, pin }) });
      await this.refresh();
    });
  }

  async signOut(): Promise<void> {
    if (!this.cart.isEmpty && !this.deps.confirm("Discard the current sale and sign out?")) return;
    await this.run(async () => {
      await this.deps.api.delete("/session");
      this.cart.clear();
      this.pendingSaleId = null;
      this.set({ session: null, recent: [] });
      this.syncCart();
    });
  }

  addItem(item: MenuItem): void {
    this.cart.add(item);
    this.pendingSaleId = null; // the sale changed, so it's a new sale
    this.syncCart();
  }

  removeItem(itemId: number): void {
    this.cart.remove(itemId);
    this.pendingSaleId = null;
    this.syncCart();
  }

  clearCart(): void {
    this.cart.clear();
    this.pendingSaleId = null;
    this.syncCart();
  }

  async recordSale(): Promise<void> {
    if (this.cart.isEmpty) return;
    this.pendingSaleId ??= this.deps.uuid();
    const payload = { id: this.pendingSaleId, lines: this.cart.toPayload() };
    await this.run(async () => {
      const { sale } = await this.deps.api.post<{ sale: Sale }>("/sales", payload);
      this.cart.clear();
      this.pendingSaleId = null;
      this.syncCart();
      this.showFlash(`Sale recorded: ${formatCents(sale.totalCents)}`);
      await this.refresh();
    });
  }

  async voidSale(sale: Sale): Promise<void> {
    if (!this.deps.confirm(`Void the ${formatCents(sale.totalCents)} sale? This can't be undone.`)) return;
    await this.run(async () => {
      await this.deps.api.post(`/sales/${encodeURIComponent(sale.id)}/void`);
      this.showFlash(`Sale voided: ${formatCents(sale.totalCents)}`);
      await this.refresh();
    });
  }

  toggleLines(): void {
    this.set({ showLines: !this.state.showLines });
  }

  toggleRecent(): void {
    this.set({ showRecent: !this.state.showRecent });
  }

  private showFlash(message: string): void {
    this.set({ notice: message });
    clearTimeout(this.flashTimer);
    this.flashTimer = setTimeout(() => this.set({ notice: null }), this.deps.flashMs ?? 3000);
  }
}
