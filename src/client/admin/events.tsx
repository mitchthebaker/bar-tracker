import { useState, type FormEvent, type ReactNode } from "react";
import { Archive, ArchiveRestore, CalendarPlus } from "lucide-react";
import type { EventInfo } from "../../shared/types";
import { DangerButton } from "@/components/danger-button";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOptGroup, NativeSelectOption } from "@/components/ui/native-select";
import type { AdminStore } from "./store";

interface Props {
  store: AdminStore;
  events: EventInfo[];
  event: EventInfo;
  busy: boolean;
}

/** Chooses the event every tab shows. Archived events stay reachable, to restore them. */
export function EventPicker({ store, events, event, busy }: Props) {
  const open = events.filter((e) => !e.archivedAt);
  const archived = events.filter((e) => e.archivedAt);
  return (
    <div className="grid gap-2">
      <div className="flex items-center gap-3">
        <Label htmlFor="event-picker" className="shrink-0">
          Event
        </Label>
        <NativeSelect
          id="event-picker"
          className="min-w-0 flex-1"
          value={event.id}
          disabled={busy}
          onChange={(e) => void store.selectEvent(Number(e.target.value))}
        >
          {open.map((e) => (
            <NativeSelectOption key={e.id} value={e.id}>
              {e.name}
            </NativeSelectOption>
          ))}
          {archived.length > 0 && (
            <NativeSelectOptGroup label="Archived">
              {archived.map((e) => (
                <NativeSelectOption key={e.id} value={e.id}>
                  {e.name}
                </NativeSelectOption>
              ))}
            </NativeSelectOptGroup>
          )}
        </NativeSelect>
      </div>
      {event.archivedAt && (
        <Alert role="note" data-testid="archived-note">
          <Archive />
          <AlertTitle>This event is archived</AlertTitle>
          <AlertDescription>Cashiers can't sign in to it. Restore it at the bottom of Overview.</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

/** Rename, archive or restore the selected event, and create new ones. */
export function EventSettings({ store, event, busy }: Omit<Props, "events">) {
  return (
    <>
      <Card>
        <CardHeader>
          <CardTitle>This event</CardTitle>
          <CardDescription>
            Each event has its own menu, stock, sales and event PINs. Use a separate event to practise without touching
            the real one.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-4">
          <NameForm
            key={event.id}
            id="event-name"
            label="Name"
            initial={event.name}
            submitLabel="Rename"
            busy={busy}
            onSubmit={(name) => store.renameEvent(name)}
            keepValue
          />
          {event.archivedAt ? (
            <Button variant="outline" className="justify-self-start" disabled={busy} onClick={() => void store.setArchived(false)}>
              <ArchiveRestore />
              Restore event
            </Button>
          ) : (
            <DangerButton className="justify-self-start" disabled={busy} onClick={() => void store.setArchived(true)}>
              <Archive />
              Archive event
            </DangerButton>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>New event</CardTitle>
          <CardDescription>
            Starts with the default menu (placeholder prices, no stock). Then create an event PIN for it under Access.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <NameForm
            id="new-event-name"
            label="Event name"
            placeholder="e.g. Test event"
            initial=""
            submitLabel="Create event"
            icon={<CalendarPlus />}
            busy={busy}
            onSubmit={(name) => store.createEvent(name)}
          />
        </CardContent>
      </Card>
    </>
  );
}

function NameForm(props: {
  id: string;
  label: string;
  initial: string;
  placeholder?: string;
  submitLabel: string;
  icon?: ReactNode;
  busy: boolean;
  onSubmit: (name: string) => Promise<boolean>;
  /** Keep the saved name in the field (rename) rather than clearing it (create). */
  keepValue?: boolean;
}) {
  const [name, setName] = useState(props.initial);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if ((await props.onSubmit(trimmed)) && !props.keepValue) setName("");
  };
  return (
    <form className="grid gap-2 sm:grid-cols-[1fr_auto] sm:items-end" onSubmit={(e) => void submit(e)}>
      <div className="grid gap-2">
        <Label htmlFor={props.id}>{props.label}</Label>
        <Input
          id={props.id}
          required
          maxLength={60}
          placeholder={props.placeholder}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <Button type="submit" variant="outline" disabled={props.busy}>
        {props.icon}
        {props.submitLabel}
      </Button>
    </form>
  );
}
