import { useEffect, useState } from "react";
import { cn } from "cn";
import { ChevronDown, ChevronUp, History, LogOut, Minus, Plus } from "lucide-react";
import { CATEGORIES, CATEGORY_LABELS } from "../../shared/categories";
import { formatCents } from "../../shared/money";
import type { MenuItem, Sale } from "../../shared/types";
import { pluralUnit } from "../../shared/units";
import { AppHeader, headerButtonClass } from "@/components/app-header";
import { DangerButton } from "@/components/danger-button";
import { ItemVisual } from "@/components/item-visual";
import { Messages } from "@/components/messages";
import { Loading, SignInCard } from "@/components/sign-in-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { formatTime, useStore } from "@/lib/store";
import type { CashierState, CashierStore } from "./store";

/** "1 glass left", "5 glasses left", "3 cans left"; units like "each" are left out. */
export function stockLabel(count: number, unit: string): string {
  if (/^each$/i.test(unit)) return `${count} left`;
  return `${count} ${pluralUnit(count, unit)} left`;
}

export function CashierApp({ store }: { store: CashierStore }) {
  const state = useStore(store);

  useEffect(() => {
    void store.start();
    // Stock changes as other phones sell, so reload whenever the phone comes back to the tab.
    const onVisible = () => {
      if (document.visibilityState === "visible" && store.getSnapshot().session) store.refresh().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [store]);

  if (state.loading) return <Loading />;
  if (!state.session) return <CashierSignIn store={store} state={state} />;
  return (
    <>
      <AppHeader title={state.session.eventName ?? state.config.eventName} subtitle={state.session.name}>
        <Button
          variant="ghost"
          className={headerButtonClass}
          onClick={() => void store.signOut()}
          disabled={state.busy}
        >
          <LogOut />
          Sign out
        </Button>
      </AppHeader>
      {/* Bottom padding keeps the last items clear of the fixed cart panel. */}
      <main className="mx-auto max-w-5xl px-4 pt-4 pb-80">
        <Menu store={store} state={state} />
        <RecentSales store={store} state={state} />
      </main>
      <CartPanel store={store} state={state} />
    </>
  );
}

interface ViewProps {
  store: CashierStore;
  state: CashierState;
}

function CashierSignIn({ store, state }: ViewProps) {
  const [name, setName] = useState("");
  const [pin, setPin] = useState("");
  return (
    <SignInCard
      title={state.config.eventName}
      description="Cashier sign-in"
      error={state.error}
      busy={state.busy}
      submitLabel="Start selling"
      onSubmit={() => void store.signIn(name.trim(), pin)}
    >
      <div className="grid gap-2">
        <Label htmlFor="cashier-name">Your name</Label>
        <Input
          id="cashier-name"
          autoComplete="name"
          required
          maxLength={40}
          placeholder="e.g. Sam"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <div className="grid gap-2">
        <Label htmlFor="event-pin">Event PIN</Label>
        <Input
          id="event-pin"
          type="password"
          inputMode="numeric"
          autoComplete="off"
          required
          maxLength={64}
          value={pin}
          onChange={(e) => setPin(e.target.value)}
        />
      </div>
    </SignInCard>
  );
}

function Menu({ store, state }: ViewProps) {
  if (state.items.length === 0) {
    return <p className="text-muted-foreground">No items are set up yet. Ask an organizer to add them on the admin page.</p>;
  }
  const qty = new Map(state.lines.map((l) => [l.item.id, l.qty]));
  return (
    <div className="grid gap-6">
      {CATEGORIES.map((category) => {
        const items = state.items.filter((i) => i.category === category);
        if (items.length === 0) return null;
        return (
          <section key={category} className="grid gap-3">
            <h2 className="text-lg font-semibold">{CATEGORY_LABELS[category]}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {items.map((item) => (
                <ItemTile key={item.id} item={item} qty={qty.get(item.id) ?? 0} onAdd={() => store.addItem(item)} />
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}

function ItemTile({ item, qty, onAdd }: { item: MenuItem; qty: number; onAdd: () => void }) {
  const stockText = item.stock === "out" ? "Out of stock" : stockLabel(item.remainingUnits, item.saleUnit);
  return (
    <button
      type="button"
      data-item={item.name}
      data-stock={item.stock}
      aria-label={`Add ${item.name}, ${formatCents(item.priceCents)} per ${item.saleUnit}${qty ? `, ${qty} in sale` : ""}`}
      onClick={onAdd}
      className={cn(
        "relative grid min-h-26 touch-manipulation content-start gap-1 rounded-xl border-2 bg-card p-3 text-left shadow-xs transition-transform select-none active:scale-[0.97]",
        qty ? "border-primary bg-accent" : "border-border",
        item.stock === "out" && "opacity-60",
      )}
    >
      <ItemVisual item={item} className="mb-1 h-16 w-full rounded-lg" />
      <span className="text-lg leading-tight font-bold">{item.name}</span>
      <span className="font-medium">
        {formatCents(item.priceCents)} / {item.saleUnit}
      </span>
      <span
        data-part="stock"
        className={cn(
          "text-sm text-muted-foreground",
          item.stock === "low" && "font-semibold text-warning",
          item.stock === "out" && "font-semibold text-destructive",
        )}
      >
        {stockText}
      </span>
      {qty > 0 && (
        <Badge data-part="qty" aria-hidden="true" className="absolute top-2 right-2 size-8 rounded-full text-sm tabular-nums">
          {qty}
        </Badge>
      )}
    </button>
  );
}

/** A sale with more lines than this collapses to a one-line summary, so the menu stays visible. */
export const CART_LINES_SHOWN = 2;

function CartPanel({ store, state }: ViewProps) {
  const { venmoHandle } = state.config;
  const empty = state.lines.length === 0;
  const collapsible = state.lines.length > CART_LINES_SHOWN;
  const showLines = !collapsible || state.showLines;
  const itemCount = state.lines.reduce((n, l) => n + l.qty, 0);
  return (
    <aside
      aria-label="Current sale"
      className="fixed inset-x-0 bottom-0 z-10 border-t bg-card pb-[env(safe-area-inset-bottom)] shadow-[0_-6px_20px_rgb(11_37_69/0.12)]"
    >
      {/* grid-cols-1 (minmax(0, 1fr)) lets the summary truncate instead of widening the panel. */}
      <div className="mx-auto grid max-w-5xl grid-cols-1 gap-2 px-4 py-3">
        {/* Messages live in the always-visible bottom panel so they're seen however far the menu is scrolled. */}
        <Messages error={state.error} notice={state.notice} />
        {collapsible && (
          <Button
            variant="ghost"
            aria-expanded={state.showLines}
            aria-controls="cart-lines"
            onClick={() => store.toggleLines()}
            className="h-11 min-w-0 justify-between gap-3 px-2 text-base"
          >
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="font-semibold">{itemCount} items</span>
              {!state.showLines && (
                <span className="truncate font-normal text-muted-foreground">
                  {state.lines.map((l) => l.item.name).join(", ")}
                </span>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-1 text-sm text-muted-foreground">
              {state.showLines ? "Hide" : "Edit"}
              {state.showLines ? <ChevronDown /> : <ChevronUp />}
            </span>
          </Button>
        )}
        {empty ? (
          <p className="text-center text-muted-foreground">Tap items to start a sale</p>
        ) : (
          showLines && (
            <ul id="cart-lines" className="grid max-h-[40vh] gap-1 overflow-y-auto">
              {state.lines.map((line) => (
                <li key={line.item.id} data-cart-item={line.item.name} className="grid grid-cols-[1fr_auto_auto_auto] items-center gap-2">
                  <span className="font-semibold">
                    {line.qty} × {line.item.name}
                  </span>
                  <span className="tabular-nums">{formatCents(line.item.priceCents * line.qty)}</span>
                  <Button variant="outline" size="icon" aria-label={`Remove one ${line.item.name}`} onClick={() => store.removeItem(line.item.id)}>
                    <Minus />
                  </Button>
                  <Button variant="outline" size="icon" aria-label={`Add one ${line.item.name}`} onClick={() => store.addItem(line.item)}>
                    <Plus />
                  </Button>
                </li>
              ))}
            </ul>
          )
        )}
        <div className="flex items-baseline justify-between gap-4">
          <span className="font-semibold text-muted-foreground">
            {venmoHandle ? `Charge via Venmo @${venmoHandle}` : "Charge via Venmo"}
          </span>
          <output data-testid="charge-total" className="text-4xl font-extrabold tabular-nums">
            {formatCents(state.totalCents)}
          </output>
        </div>
        <div className="grid grid-cols-[1fr_2.5fr] gap-2">
          <Button variant="outline" size="lg" onClick={() => store.clearCart()} disabled={empty || state.busy}>
            Clear
          </Button>
          <Button
            size="lg"
            data-testid="record-sale"
            className="text-lg"
            onClick={() => void store.recordSale()}
            disabled={empty || state.busy}
          >
            {state.busy ? "Saving…" : "Paid: Record sale"}
          </Button>
        </div>
      </div>
    </aside>
  );
}

function RecentSales({ store, state }: ViewProps) {
  return (
    <section className="mt-8 grid gap-3">
      <Button variant="outline" className="justify-self-start" aria-expanded={state.showRecent} onClick={() => store.toggleRecent()}>
        <History />
        {state.showRecent ? "Hide my recent sales" : "Show my recent sales"}
      </Button>
      {state.showRecent &&
        (state.recent.length === 0 ? (
          <p className="text-muted-foreground">No sales yet on this device.</p>
        ) : (
          <ul className="grid gap-2">
            {state.recent.map((sale) => (
              <RecentSale key={sale.id} sale={sale} busy={state.busy} onVoid={() => void store.voidSale(sale)} />
            ))}
          </ul>
        ))}
    </section>
  );
}

function RecentSale({ sale, busy, onVoid }: { sale: Sale; busy: boolean; onVoid: () => void }) {
  return (
    <li
      data-testid="recent-sale"
      className={cn(
        "grid grid-cols-[1fr_auto_auto] items-center gap-3 rounded-lg border bg-card px-3 py-2",
        sale.voidedAt && "line-through opacity-60",
      )}
    >
      <span>
        {formatTime(sale.createdAt)} · {sale.lines.map((l) => `${l.qty} × ${l.itemName}`).join(", ")}
      </span>
      <strong className="tabular-nums">{formatCents(sale.totalCents)}</strong>
      {sale.voidedAt ? (
        <Badge variant="secondary">Voided</Badge>
      ) : (
        <DangerButton onClick={onVoid} disabled={busy}>
          Void
        </DangerButton>
      )}
    </li>
  );
}
