import { formatCents } from "../../shared/money";
import type { AccessPin, AdminItem, CreatedPin, PinRole, PinsResponse, PublicConfig, Report, Sale, SessionInfo } from "../../shared/types";
import type { ApiClient, ApiError } from "../api";
import { ActionStore, type ActionState } from "../lib/store";
import type { ItemFormValues } from "./item-form-values";

export interface AdminDeps {
  api: ApiClient;
  confirm: (message: string) => boolean;
  /** Turns a picked photo into a small upload (shrinkImage in the browser). */
  shrinkImage: (file: Blob) => Promise<Blob>;
}

export interface AdminState extends ActionState {
  loading: boolean;
  config: PublicConfig;
  /** Who's signed in (the admin PIN's label, or "Admin"); null when signed out. */
  adminName: string | null;
  report: Report | null;
  sales: Sale[];
  pins: PinsResponse | null;
  /** A PIN just created, shown once until dismissed. */
  createdPin: CreatedPin | null;
}

export const PIN_ROLE_LABELS: Record<PinRole, string> = { cashier: "Event PIN", admin: "Admin PIN" };

export class AdminStore extends ActionStore<AdminState> {
  constructor(private readonly deps: AdminDeps) {
    super({
      loading: true,
      config: { eventName: "Bar Tracker", venmoHandle: "" },
      adminName: null,
      report: null,
      sales: [],
      pins: null,
      createdPin: null,
      busy: false,
      error: null,
      notice: null,
    });
  }

  async start(): Promise<void> {
    try {
      this.set({ config: await this.deps.api.get<PublicConfig>("/config") });
      const session = await this.deps.api.get<SessionInfo>("/admin/session");
      await this.refresh();
      this.set({ adminName: session.name });
    } catch (err) {
      this.handleError(err, true);
    }
    this.set({ loading: false });
  }

  async refresh(): Promise<void> {
    const [report, { sales }, pins] = await Promise.all([
      this.deps.api.get<Report>("/admin/report"),
      this.deps.api.get<{ sales: Sale[] }>("/admin/sales"),
      this.deps.api.get<PinsResponse>("/admin/pins"),
    ]);
    this.set({ report, sales, pins });
  }

  protected onUnauthorized(err: ApiError, silent: boolean): void {
    const wasSignedIn = this.state.adminName !== null;
    const error = wasSignedIn ? "Your admin session ended. Please sign in again." : silent ? null : err.message;
    this.set({ adminName: null, report: null, sales: [], pins: null, createdPin: null, error });
  }

  signIn(pin: string): Promise<boolean> {
    return this.run(async () => {
      const session = await this.deps.api.post<SessionInfo>("/admin/session", { pin });
      await this.refresh();
      this.set({ adminName: session.name });
    });
  }

  async signOut(): Promise<void> {
    await this.run(async () => {
      await this.deps.api.delete("/admin/session");
      this.set({ adminName: null, report: null, sales: [], pins: null, createdPin: null });
    });
  }

  /** Creates (id null) or updates an item. Resolves to whether it saved. */
  saveItem(id: number | null, values: ItemFormValues): Promise<boolean> {
    return this.run(async () => {
      if (id === null) await this.deps.api.post("/admin/items", values);
      else await this.deps.api.patch(`/admin/items/${id}`, values);
      await this.refresh();
      this.set({ notice: `Saved ${values.name}` });
    });
  }

  /** Shrinks a picked photo and uploads it as the item's picture. */
  uploadImage(item: AdminItem, file: Blob): Promise<boolean> {
    return this.run(async () => {
      const image = await this.deps.shrinkImage(file);
      await this.deps.api.put(`/admin/items/${item.id}/image`, image);
      await this.refresh();
      this.set({ notice: `Saved the photo for ${item.name}` });
    });
  }

  async removeImage(item: AdminItem): Promise<void> {
    if (!this.deps.confirm(`Remove the photo for ${item.name}? Its icon is shown instead.`)) return;
    await this.run(async () => {
      await this.deps.api.delete(`/admin/items/${item.id}/image`);
      await this.refresh();
      this.set({ notice: `Removed the photo for ${item.name}` });
    });
  }

  async voidSale(sale: Sale): Promise<void> {
    if (!this.deps.confirm(`Void ${sale.cashier}'s ${formatCents(sale.totalCents)} sale?`)) return;
    await this.run(async () => {
      await this.deps.api.post(`/admin/sales/${encodeURIComponent(sale.id)}/void`);
      await this.refresh();
      this.set({ notice: "Sale voided" });
    });
  }

  /** Creates a PIN; leave `pin` out to have the server generate one. */
  createPin(input: { role: PinRole; label: string; pin?: string }): Promise<boolean> {
    return this.run(async () => {
      const created = await this.deps.api.post<CreatedPin>("/admin/pins", input);
      await this.refresh();
      this.set({ createdPin: created });
    });
  }

  dismissCreatedPin(): void {
    this.set({ createdPin: null });
  }

  async revokePin(pin: AccessPin): Promise<void> {
    const message = `Revoke the ${PIN_ROLE_LABELS[pin.role].toLowerCase()} "${pin.label}"? Anyone signed in with it is signed out.`;
    if (!this.deps.confirm(message)) return;
    await this.run(async () => {
      await this.deps.api.post(`/admin/pins/${pin.id}/revoke`);
      await this.refresh();
      this.set({ notice: `Revoked ${pin.label}` });
    });
  }
}
