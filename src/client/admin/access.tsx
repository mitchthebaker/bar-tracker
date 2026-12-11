import { useState, type FormEvent } from "react";
import { KeyRound, ShieldCheck } from "lucide-react";
import type { CreatedPin, EventInfo, PinRole, PinsResponse } from "../../shared/types";
import { DangerButton } from "@/components/danger-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatTime } from "@/lib/store";
import { PIN_ROLE_LABELS, type AdminStore } from "./store";

interface Props {
  store: AdminStore;
  event: EventInfo;
  pins: PinsResponse;
  createdPin: CreatedPin | null;
  busy: boolean;
}

export function Access({ store, event, pins, createdPin, busy }: Props) {
  return (
    <div className="grid grid-cols-1 gap-4">
      {createdPin && <NewPin created={createdPin} onDone={() => store.dismissCreatedPin()} />}
      <CreatePinForm store={store} event={event} busy={busy} />
      <PinList store={store} pins={pins} busy={busy} />
      <SecretsNote secrets={pins.secrets} />
    </div>
  );
}

function NewPin({ created, onDone }: { created: CreatedPin; onDone: () => void }) {
  return (
    <Alert role="status" className="border-primary/40 bg-accent">
      <KeyRound />
      <AlertTitle>
        {PIN_ROLE_LABELS[created.pin.role]} for {created.pin.label}
      </AlertTitle>
      <AlertDescription className="gap-3">
        <output data-testid="new-pin" className="font-mono text-4xl font-bold tracking-[0.2em] text-foreground">
          {created.plaintext}
        </output>
        <p>Write it down or share it now. It won't be shown again.</p>
        <Button variant="outline" size="sm" onClick={onDone}>
          Done
        </Button>
      </AlertDescription>
    </Alert>
  );
}

function CreatePinForm({ store, event, busy }: { store: AdminStore; event: EventInfo; busy: boolean }) {
  const [role, setRole] = useState<PinRole>("cashier");
  const [label, setLabel] = useState("");
  const [pin, setPin] = useState("");

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const created = await store.createPin({ role, label: label.trim(), ...(pin ? { pin } : {}) });
    if (created) {
      setLabel("");
      setPin("");
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Create a PIN</CardTitle>
        <CardDescription>
          Event PINs sign cashiers in to <strong className="text-foreground">{event.name}</strong>. Admin PINs open this
          page for every event, and their label is the name shown in the audit trail.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form className="grid gap-4 sm:grid-cols-[auto_1fr_1fr_auto] sm:items-end" onSubmit={(e) => void submit(e)}>
          <div className="grid gap-2">
            <Label htmlFor="pin-role">Type</Label>
            <NativeSelect id="pin-role" value={role} onChange={(e) => setRole(e.target.value as PinRole)}>
              <NativeSelectOption value="cashier">{PIN_ROLE_LABELS.cashier}</NativeSelectOption>
              <NativeSelectOption value="admin">{PIN_ROLE_LABELS.admin}</NativeSelectOption>
            </NativeSelect>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pin-label">{role === "admin" ? "Organizer's name" : "Label"}</Label>
            <Input
              id="pin-label"
              required
              maxLength={40}
              placeholder={role === "admin" ? "e.g. Jamie" : "e.g. Volunteers"}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="pin-value">PIN (optional)</Label>
            <Input
              id="pin-value"
              inputMode="numeric"
              autoComplete="off"
              pattern="\d{6,12}"
              title="6 to 12 digits"
              placeholder="Random 6 digits"
              value={pin}
              onChange={(e) => setPin(e.target.value.replace(/\D/g, ""))}
            />
          </div>
          <Button type="submit" disabled={busy}>
            Create PIN
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}

function PinList({ store, pins, busy }: { store: AdminStore; pins: PinsResponse; busy: boolean }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>PINs</CardTitle>
        <CardDescription>Revoking a PIN signs out every phone that used it.</CardDescription>
      </CardHeader>
      <CardContent>
        {pins.pins.length === 0 ? (
          <p className="text-sm text-muted-foreground">No PINs created here yet.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Label</TableHead>
                {/* On phones, type and creation fold under the label so Revoke stays on screen. */}
                <TableHead className="hidden sm:table-cell">Type</TableHead>
                <TableHead className="hidden sm:table-cell">Created</TableHead>
                <TableHead className="text-right">Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {pins.pins.map((pin) => {
                const role = (
                  <Badge variant={pin.role === "admin" ? "default" : "secondary"}>{PIN_ROLE_LABELS[pin.role]}</Badge>
                );
                const created = `${formatTime(pin.createdAt)} by ${pin.createdBy}`;
                return (
                  <TableRow key={pin.id} data-pin={pin.label} className={pin.revokedAt ? "text-muted-foreground" : undefined}>
                    <TableCell className="font-medium whitespace-normal">
                      {pin.label}
                      {pin.id === pins.currentPinId && (
                        <Badge variant="outline" className="ml-2">
                          You
                        </Badge>
                      )}
                      <span className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs font-normal text-muted-foreground sm:hidden">
                        {role}
                        {created}
                      </span>
                    </TableCell>
                    <TableCell className="hidden sm:table-cell">{role}</TableCell>
                    <TableCell className="hidden sm:table-cell">{created}</TableCell>
                    <TableCell className="text-right whitespace-normal">
                      {pin.revokedAt ? (
                        <span>Revoked by {pin.revokedBy}</span>
                      ) : (
                        <DangerButton
                          size="sm"
                          onClick={() => void store.revokePin(pin)}
                          disabled={busy || pin.id === pins.currentPinId}
                        >
                          Revoke
                        </DangerButton>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function SecretsNote({ secrets }: { secrets: PinsResponse["secrets"] }) {
  return (
    <Alert role="note">
      <ShieldCheck />
      <AlertTitle>PINs set as Worker secrets</AlertTitle>
      <AlertDescription>
        <p>
          The <code>ADMIN_PIN</code> secret is the recovery PIN. It always opens this page and can't be revoked here. Change
          it with <code>wrangler secret put ADMIN_PIN</code>.
        </p>
        {secrets.event && (
          <p data-testid="event-secret-note">
            The <code>EVENT_PIN</code> secret also signs cashiers in. Once you've created event PINs here, remove it with{" "}
            <code>wrangler secret delete EVENT_PIN</code>.
          </p>
        )}
      </AlertDescription>
    </Alert>
  );
}
