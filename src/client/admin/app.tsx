import { useEffect, useState } from "react";
import { cn } from "cn";
import { Download, LogOut, ShoppingCart } from "lucide-react";
import { formatCents } from "../../shared/money";
import type { EventInfo, Report, Sale } from "../../shared/types";
import { AppHeader, headerButtonClass } from "@/components/app-header";
import { DangerButton } from "@/components/danger-button";
import { Messages } from "@/components/messages";
import { Loading, SignInCard } from "@/components/sign-in-card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { formatTime, useStore } from "@/lib/store";
import { Access } from "./access";
import { EventPicker, EventSettings } from "./events";
import { Inventory } from "./inventory";
import type { AdminState, AdminStore } from "./store";

export function AdminApp({ store }: { store: AdminStore }) {
  const state = useStore(store);
  useEffect(() => void store.start(), [store]);

  if (state.loading) return <Loading />;
  if (state.adminName === null) return <AdminSignIn store={store} state={state} />;
  return <Dashboard store={store} state={state as SignedInState} />;
}

type SignedInState = AdminState & { adminName: string; report: Report; pins: NonNullable<AdminState["pins"]>; eventId: number };

function AdminSignIn({ store, state }: { store: AdminStore; state: AdminState }) {
  const [pin, setPin] = useState("");
  return (
    <SignInCard
      title={state.config.eventName}
      description="Organizer sign-in"
      error={state.error}
      busy={state.busy}
      submitLabel="Sign in"
      onSubmit={() => void store.signIn(pin)}
    >
      <div className="grid gap-2">
        <Label htmlFor="admin-pin">Admin PIN</Label>
        <Input
          id="admin-pin"
          type="password"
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

function Dashboard({ store, state }: { store: AdminStore; state: SignedInState }) {
  const event = state.events.find((e) => e.id === state.eventId)!;
  return (
    <>
      <AppHeader title={event.name} subtitle={state.adminName === "Admin" ? "Admin" : `Admin · ${state.adminName}`}>
        <Button asChild variant="ghost" className={headerButtonClass}>
          <a href="/">
            <ShoppingCart />
            <span className="max-sm:sr-only">Cashier screen</span>
          </a>
        </Button>
        <Button variant="ghost" className={headerButtonClass} onClick={() => void store.signOut()}>
          <LogOut />
          <span className="max-sm:sr-only">Sign out</span>
        </Button>
      </AppHeader>
      {/* grid-cols-1 (minmax(0, 1fr)) keeps wide tables scrolling inside their card instead of widening the page. */}
      <main className="mx-auto grid max-w-5xl grid-cols-1 gap-4 px-4 py-4">
        <Messages error={state.error} notice={state.notice} />
        <EventPicker store={store} events={state.events} event={event} busy={state.busy} />
        <Tabs defaultValue="overview">
          <TabsList className="w-full sm:w-fit">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="inventory">Inventory</TabsTrigger>
            <TabsTrigger value="sales">Sales</TabsTrigger>
            <TabsTrigger value="access">Access</TabsTrigger>
          </TabsList>
          <TabsContent value="overview" className="grid gap-4 pt-2">
            <Overview report={state.report} event={event} />
            <EventSettings store={store} event={event} busy={state.busy} />
          </TabsContent>
          <TabsContent value="inventory" className="pt-2">
            <Inventory store={store} items={state.report.items} busy={state.busy} />
          </TabsContent>
          <TabsContent value="sales" className="pt-2">
            <SalesTable store={store} sales={state.sales} busy={state.busy} />
          </TabsContent>
          <TabsContent value="access" className="pt-2">
            <Access store={store} event={event} pins={state.pins} createdPin={state.createdPin} busy={state.busy} />
          </TabsContent>
        </Tabs>
      </main>
    </>
  );
}

function Overview({ report, event }: { report: Report; event: EventInfo }) {
  const base = `/api/admin/events/${event.id}`;
  const stats: [string, string][] = [
    ["Revenue", formatCents(report.totals.revenueCents)],
    ["Sales", String(report.totals.salesCount)],
    ["Items sold", String(report.totals.itemsSold)],
    ["Voided", String(report.totals.voidedCount)],
  ];
  return (
    <>
      <div data-testid="stats" className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map(([label, value]) => (
          <Card key={label} data-stat={label} className="gap-1 px-4 py-4">
            <span className="text-sm text-muted-foreground">{label}</span>
            <span data-part="value" className="text-2xl font-bold tabular-nums">
              {value}
            </span>
          </Card>
        ))}
      </div>
      {report.byCashier.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle>By cashier</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Cashier</TableHead>
                  <TableHead className="text-right">Sales</TableHead>
                  <TableHead className="text-right">Revenue</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.byCashier.map((c) => (
                  <TableRow key={c.cashier}>
                    <TableCell>{c.cashier}</TableCell>
                    <TableCell className="text-right tabular-nums">{c.salesCount}</TableCell>
                    <TableCell className="text-right tabular-nums">{formatCents(c.revenueCents)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}
      <Card>
        <CardHeader>
          <CardTitle>Export</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          {[
            [`${base}/export.xlsx`, "Download Excel (.xlsx)"],
            [`${base}/export/reconciliation.csv`, "Reconciliation CSV"],
            [`${base}/export/sales.csv`, "Sales CSV"],
            [`${base}/export/lines.csv`, "Line items CSV"],
          ].map(([href, label], i) => (
            <Button key={href} asChild variant={i === 0 ? "default" : "outline"}>
              <a href={href} download>
                <Download />
                {label}
              </a>
            </Button>
          ))}
        </CardContent>
      </Card>
    </>
  );
}

function SalesTable({ store, sales, busy }: { store: AdminStore; sales: Sale[]; busy: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Latest sales</CardTitle>
      </CardHeader>
      <CardContent>
        {sales.length === 0 ? (
          <p className="text-sm text-muted-foreground">No sales yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                {/* On phones, time and cashier fold under the items so Void stays on screen. */}
                <TableHead className="hidden sm:table-cell">Time</TableHead>
                <TableHead className="hidden sm:table-cell">Cashier</TableHead>
                <TableHead>Items</TableHead>
                <TableHead className="text-right">Total</TableHead>
                <TableHead className="text-right">
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {sales.map((sale) => (
                <TableRow key={sale.id} data-voided={sale.voidedAt ? "" : undefined}>
                  <TableCell className="hidden sm:table-cell">{formatTime(sale.createdAt)}</TableCell>
                  <TableCell className="hidden sm:table-cell">{sale.cashier}</TableCell>
                  <TableCell className="whitespace-normal">
                    <span className={cn(sale.voidedAt && "line-through opacity-60")}>
                      {sale.lines.map((l) => `${l.qty} × ${l.itemName}`).join(", ")}
                    </span>
                    <span className="mt-1 block text-xs text-muted-foreground sm:hidden">
                      {formatTime(sale.createdAt)} · {sale.cashier}
                    </span>
                  </TableCell>
                  <TableCell className={cn("text-right tabular-nums", sale.voidedAt && "line-through opacity-60")}>
                    {formatCents(sale.totalCents)}
                  </TableCell>
                  <TableCell className="text-right">
                    {sale.voidedAt ? (
                      <Badge variant="secondary" className="rounded-md whitespace-normal">
                        Voided by {sale.voidedBy}
                      </Badge>
                    ) : (
                      <DangerButton size="sm" onClick={() => void store.voidSale(sale)} disabled={busy}>
                        Void
                      </DangerButton>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}
