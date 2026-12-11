import { formatCents } from "../../shared/money";
import type {
  AccessPin,
  AdminItem,
  CreatedPin,
  EventInfo,
  PinRole,
  PinsResponse,
  PublicConfig,
  Report,
  Sale,
  SessionInfo,
} from "../../shared/types";
import type { ApiClient, ApiError } from "../api";
import { ActionStore, type ActionState } from "../lib/store";
import type { ItemFormValues } from "./item-form-values";

export interface AdminDeps {
  api: ApiClient;
  confirm: (message: string) => boolean;
  /** Turns a picked photo into a small upload (shrinkImage in the browser). */
  shrinkImage: (file: Blob) => Promise<Blob>;
  /** Remembers the chosen event on this device (localStorage in the browser). */
  savedEvent?: { load(): number | null; save(id: number): void };
}

export interface AdminState extends ActionState {
  loading: boolean;
  config: PublicConfig;
  /** Who's signed in (the admin PIN's label, or "Admin"); null when signed out. */
  adminName: string | null;
  events: EventInfo[];
  /** The event every tab shows (ADR-023). */
  eventId: number | null;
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
      events: [],
      eventId: null,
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

  /** The selected event; undefined before the first load. */
  get event(): EventInfo | undefined {
    return this.state.events.find((e) => e.id === this.state.eventId);
  }

  private get eventPath(): string {
    return `/admin/events/${this.state.eventId}`;
  }

  /**
   * Reloads the events and the chosen event's data: `wanted`, else the current
   * selection, else the one saved on this device, else the oldest open event.
   * (There's always at least one: events are never deleted.) The selection
   * changes only once its data has loaded.
   */
  async refresh(wanted?: number): Promise<void> {
    const { events } = await this.deps.api.get<{ events: EventInfo[] }>("/admin/events");
    wanted ??= this.state.eventId ?? this.deps.savedEvent?.load() ?? undefined;
    const event = events.find((e) => e.id === wanted) ?? events.find((e) => !e.archivedAt) ?? events[0]!;
    const base = `/admin/events/${event.id}`;
    const [report, { sales }, pins] = await Promise.all([
      this.deps.api.get<Report>(`${base}/report`),
      this.deps.api.get<{ sales: Sale[] }>(`${base}/sales`),
      this.deps.api.get<PinsResponse>(`${base}/pins`),
    ]);
    this.set({ events, eventId: event.id, report, sales, pins });
  }

  selectEvent(id: number): Promise<boolean> {
    return this.run(async () => {
      this.deps.savedEvent?.save(id);
      await this.refresh(id);
      this.set({ createdPin: null });
    });
  }

  /** Creates an event (with the default menu) and switches to it. */
  createEvent(name: string): Promise<boolean> {
    return this.run(async () => {
      const { event } = await this.deps.api.post<{ event: EventInfo }>("/admin/events", { name });
      this.deps.savedEvent?.save(event.id);
      await this.refresh(event.id);
      this.set({ createdPin: null, notice: `Created ${event.name} with the default menu` });
    });
  }

  renameEvent(name: string): Promise<boolean> {
    return this.run(async () => {
      await this.deps.api.patch(`/admin/events/${this.state.eventId}`, { name });
      await this.refresh();
      this.set({ notice: `Renamed the event to ${name}` });
    });
  }

  /** Archives (hides it, and stops its event PINs) or restores the selected event. */
  async setArchived(archived: boolean): Promise<void> {
    const name = this.event!.name;
    const question = `Archive ${name}? Its cashiers are signed out and its event PINs stop working until you restore it.`;
    if (archived && !this.deps.confirm(question)) return;
    await this.run(async () => {
      await this.deps.api.patch(`/admin/events/${this.state.eventId}`, { archived });
      await this.refresh();
      this.set({ notice: archived ? `Archived ${name}` : `Restored ${name}` });
    });
  }

  protected onUnauthorized(err: ApiError, silent: boolean): void {
    const wasSignedIn = this.state.adminName !== null;
    const error = wasSignedIn ? "Your admin session ended. Please sign in again." : silent ? null : err.message;
    this.set({ adminName: null, events: [], report: null, sales: [], pins: null, createdPin: null, error });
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
      this.set({ adminName: null, events: [], report: null, sales: [], pins: null, createdPin: null });
    });
  }

  /** Creates (id null) or updates an item. Resolves to whether it saved. */
  saveItem(id: number | null, values: ItemFormValues): Promise<boolean> {
    return this.run(async () => {
      if (id === null) await this.deps.api.post(`${this.eventPath}/items`, values);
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
      const created = await this.deps.api.post<CreatedPin>(`${this.eventPath}/pins`, input);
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
