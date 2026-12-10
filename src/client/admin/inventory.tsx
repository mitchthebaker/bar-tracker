import { useState, type FormEvent, type ReactNode } from "react";
import { cn } from "cn";
import { ImageOff, ImagePlus, Plus } from "lucide-react";
import { CATEGORIES, CATEGORY_LABELS, type Category } from "../../shared/categories";
import { guessIcon, ICON_LABELS, ITEM_ICONS, type ItemIcon } from "../../shared/icons";
import { formatCents } from "../../shared/money";
import type { AdminItem } from "../../shared/types";
import { pluralUnit } from "../../shared/units";
import { stockLabel } from "../cashier/app";
import { DangerButton } from "@/components/danger-button";
import { ItemVisual } from "@/components/item-visual";
import { Accordion, AccordionContent, AccordionItem, AccordionTrigger } from "@/components/ui/accordion";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { fieldsFromItem, NEW_ITEM_FIELDS, parseItemFields, type ItemFormFields } from "./item-form-values";
import type { AdminStore } from "./store";

export const fmtQty = (n: number | null) => (n === null ? "n/a" : String(Math.round(n * 100) / 100));

export function Inventory({ store, items, busy }: { store: AdminStore; items: AdminItem[]; busy: boolean }) {
  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted-foreground">
        Enter starting stock and the end-of-night count in purchase units (e.g. bottles). Sales are counted in sale units
        (e.g. glasses). Tap an item to edit it.
      </p>
      <Card className="py-0">
        {/* Panels stay mounted (forceMount) so collapsing an item keeps unsaved edits; hide closed ones. */}
        <Accordion type="multiple" className="[&_[data-slot=accordion-content][data-state=closed]]:hidden">
          <AccordionItem value="new" data-item="new" className="px-4">
            <AccordionTrigger className="items-center text-base hover:no-underline">
              <span className="flex items-center gap-2 font-semibold">
                <Plus className="size-4" /> Add an item
              </span>
            </AccordionTrigger>
            <AccordionContent forceMount>
              <ItemForm store={store} item={null} busy={busy} />
            </AccordionContent>
          </AccordionItem>
          {items.map((item) => (
            <AccordionItem key={item.id} value={String(item.id)} data-item={item.name} className="px-4">
              <AccordionTrigger className="items-center hover:no-underline">
                <ItemSummary item={item} />
              </AccordionTrigger>
              <AccordionContent forceMount>
                {/* Remounts with fresh values when the saved item changes; otherwise keeps unsaved edits. */}
                <ItemForm key={JSON.stringify(fieldsFromItem(item))} store={store} item={item} busy={busy} />
              </AccordionContent>
            </AccordionItem>
          ))}
        </Accordion>
      </Card>
    </div>
  );
}

function ItemSummary({ item }: { item: AdminItem }) {
  return (
    <span className="flex min-w-0 flex-1 items-center gap-3">
      <ItemVisual item={item} className="size-11 shrink-0 rounded-md" />
      <ItemSummaryText item={item} />
    </span>
  );
}

function ItemSummaryText({ item }: { item: AdminItem }) {
  return (
    <span className="flex min-w-0 flex-1 items-center justify-between gap-3">
      <span className="grid min-w-0 gap-0.5">
        <span className="flex items-center gap-2 text-base font-semibold">
          <span className="truncate">{item.name}</span>
          {!item.active && <Badge variant="secondary">Hidden</Badge>}
        </span>
        <span className="font-normal text-muted-foreground">
          {formatCents(item.priceCents)} / {item.saleUnit} · {CATEGORY_LABELS[item.category]}
        </span>
      </span>
      <span className="grid shrink-0 gap-0.5 text-right">
        <span className="tabular-nums">{stockLabel(item.remainingUnits, item.saleUnit)}</span>
        <span className="font-normal text-muted-foreground tabular-nums">{item.soldUnits} sold</span>
      </span>
    </span>
  );
}

function Field({ id, label, className, children }: { id: string; label: string; className?: string; children: ReactNode }) {
  return (
    <div className={`grid content-start gap-2 ${className ?? ""}`}>
      <Label htmlFor={id}>{label}</Label>
      {children}
    </div>
  );
}

function ItemForm({ store, item, busy }: { store: AdminStore; item: AdminItem | null; busy: boolean }) {
  const [fields, setFields] = useState<ItemFormFields>(() => (item ? fieldsFromItem(item) : NEW_ITEM_FIELDS));
  const key = item ? `item-${item.id}` : "new";
  const id = (name: keyof ItemFormFields) => `${key}-${name}`;
  const text = (name: Exclude<keyof ItemFormFields, "active" | "category" | "icon">) => ({
    id: id(name),
    name,
    value: fields[name],
    onChange: (e: { target: { value: string } }) => setFields((f) => ({ ...f, [name]: e.target.value })),
  });

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const values = parseItemFields(fields);
    if (typeof values === "string") return store.showError(values);
    const saved = await store.saveItem(item ? item.id : null, values);
    if (saved && !item) setFields(NEW_ITEM_FIELDS);
  };

  return (
    // noValidate: parseItemFields (and the server) validate, so errors show in the
    // app's alert instead of a browser bubble on a possibly collapsed field.
    <form noValidate className="grid gap-5 pt-1" onSubmit={(e) => void submit(e)}>
      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Menu</legend>
        <Field id={id("name")} label="Name" className="sm:col-span-2">
          <Input {...text("name")} required maxLength={60} />
        </Field>
        <Field id={id("category")} label="Category">
          <NativeSelect
            id={id("category")}
            name="category"
            value={fields.category}
            onChange={(e) => setFields((f) => ({ ...f, category: e.target.value as Category }))}
          >
            {CATEGORIES.map((cat) => (
              <NativeSelectOption key={cat} value={cat}>
                {CATEGORY_LABELS[cat]}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </Field>
        <Field id={id("price")} label="Price ($)">
          <Input {...text("price")} inputMode="decimal" />
        </Field>
        <Field id={id("saleUnit")} label="Sold per">
          <Input {...text("saleUnit")} maxLength={20} placeholder="glass" />
        </Field>
        <Field id={id("sortOrder")} label="Sort order">
          <Input {...text("sortOrder")} type="number" min={0} step={1} />
        </Field>
        <div className="flex items-center gap-3 sm:col-span-2 sm:self-end sm:pb-3">
          <Checkbox
            id={id("active")}
            checked={fields.active}
            onCheckedChange={(checked) => setFields((f) => ({ ...f, active: checked === true }))}
            className="size-5"
          />
          <Label htmlFor={id("active")}>Active (shown to cashiers)</Label>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-[auto_1fr]">
        <legend className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Picture</legend>
        <ItemVisual
          item={{
            id: item?.id ?? 0,
            name: fields.name,
            category: fields.category,
            icon: fields.icon || null,
            imageVersion: item?.imageVersion ?? null,
          }}
          className="size-24 rounded-lg"
        />
        <div className="grid content-start gap-3">
          <Field id={id("icon")} label="Icon">
            <NativeSelect
              id={id("icon")}
              name="icon"
              value={fields.icon}
              onChange={(e) => setFields((f) => ({ ...f, icon: e.target.value as ItemIcon | "" }))}
            >
              <NativeSelectOption value="">Automatic ({ICON_LABELS[guessIcon(fields.name, fields.category)]})</NativeSelectOption>
              {ITEM_ICONS.map((icon) => (
                <NativeSelectOption key={icon} value={icon}>
                  {ICON_LABELS[icon]}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
          {item ? (
            <PhotoButtons store={store} item={item} busy={busy} />
          ) : (
            <p className="text-sm text-muted-foreground">Add the item first, then upload a photo.</p>
          )}
          <p className="text-sm text-muted-foreground">
            A photo, if there is one, is shown instead of the icon. Photos are shrunk before upload.
          </p>
        </div>
      </fieldset>

      <fieldset className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <legend className="mb-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase">Stock</legend>
        <Field id={id("purchaseUnit")} label="Bought per">
          <Input {...text("purchaseUnit")} maxLength={20} placeholder="bottle" />
        </Field>
        <Field id={id("unitsPerPurchase")} label="Sale units per purchase unit">
          <Input {...text("unitsPerPurchase")} type="number" min={1} step={1} />
        </Field>
        <Field id={id("startingQty")} label="Starting stock">
          <Input {...text("startingQty")} type="number" min={0} step="0.01" />
        </Field>
        <Field id={id("endingCount")} label="End-of-night count">
          <Input {...text("endingCount")} type="number" min={0} step="0.01" placeholder="not counted" />
        </Field>
      </fieldset>

      {item && (
        <dl data-testid="item-stats" className="grid grid-cols-2 gap-3 rounded-lg bg-muted p-3 sm:grid-cols-4">
          <Stat label="Sold" value={`${item.soldUnits} ${pluralUnit(item.soldUnits, item.saleUnit)}`} />
          <Stat
            label="Expected left"
            value={`${fmtQty(item.expectedRemaining)} ${pluralUnit(item.expectedRemaining, item.purchaseUnit)}`}
          />
          <Stat label="Variance" value={fmtQty(item.variance)} />
          <Stat label="Revenue" value={formatCents(item.revenueCents)} />
        </dl>
      )}

      <Button type="submit" className="sm:justify-self-start" disabled={busy}>
        {item ? "Save" : "Add item"}
      </Button>
    </form>
  );
}

/** Photo upload is immediate (it doesn't wait for Save). */
function PhotoButtons({ store, item, busy }: { store: AdminStore; item: AdminItem; busy: boolean }) {
  const inputId = `item-${item.id}-photo`;
  return (
    <div className="flex flex-wrap gap-2">
      {/* A styled label opens the native file picker (camera or library on phones). */}
      <Button
        asChild
        variant="outline"
        className={cn(
          "cursor-pointer has-[:focus-visible]:ring-[3px] has-[:focus-visible]:ring-ring/50",
          busy && "pointer-events-none opacity-50",
        )}
      >
        <label htmlFor={inputId}>
          <ImagePlus />
          {item.imageVersion ? "Replace photo" : "Upload photo"}
          <input
            id={inputId}
            type="file"
            accept="image/*"
            className="sr-only"
            disabled={busy}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // so picking the same file again still uploads
              if (file) void store.uploadImage(item, file);
            }}
          />
        </label>
      </Button>
      {item.imageVersion && (
        <DangerButton type="button" onClick={() => void store.removeImage(item)} disabled={busy}>
          <ImageOff />
          Remove photo
        </DangerButton>
      )}
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="grid gap-0.5">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="font-semibold tabular-nums">{value}</dd>
    </div>
  );
}
