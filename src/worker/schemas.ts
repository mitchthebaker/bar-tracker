import { z } from "zod";
import { CATEGORIES } from "../shared/categories";
import { ITEM_ICONS } from "../shared/icons";

const trimmed = (min: number, max: number) => z.string().trim().min(min).max(max);

const personName = () => trimmed(1, 40).regex(/^[\p{L}\p{N} .'-]+$/u, "Use letters, numbers, spaces, . ' or -");

export const cashierLoginSchema = z.object({
  pin: z.string().min(1).max(64),
  name: personName(),
});

export const adminLoginSchema = z.object({
  pin: z.string().min(1).max(64),
});

// Same characters as a cashier name: the label of an admin PIN becomes the
// admin's name in the audit trail ("Voided by Jamie (admin)").
export const pinCreateSchema = z.object({
  role: z.enum(["cashier", "admin"]),
  label: personName(),
  // Omit to have the server pick a random 6-digit PIN.
  pin: z
    .string()
    .regex(/^\d{6,12}$/, "Use 6 to 12 digits")
    .optional(),
});

const eventName = () => trimmed(1, 60);

export const eventCreateSchema = z.object({ name: eventName() });

// No defaults: a partial update must never reset fields it didn't send.
export const eventUpdateSchema = z
  .object({ name: eventName(), archived: z.boolean() })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

export const MAX_QTY_PER_LINE = 99;
export const MAX_LINES_PER_SALE = 50;

export const saleSchema = z.object({
  id: z.uuid(),
  lines: z
    .array(
      z.object({
        itemId: z.number().int().positive(),
        qty: z.number().int().min(1).max(MAX_QTY_PER_LINE),
      }),
    )
    .min(1)
    .max(MAX_LINES_PER_SALE)
    .refine((lines) => new Set(lines.map((l) => l.itemId)).size === lines.length, "Duplicate items in sale"),
});

const quantity = z.number().min(0).max(100_000).multipleOf(0.01);

const itemFields = {
  name: trimmed(1, 60),
  category: z.enum(CATEGORIES),
  priceCents: z.number().int().min(0).max(100_000),
  saleUnit: trimmed(1, 20),
  purchaseUnit: trimmed(1, 20),
  unitsPerPurchase: z.number().int().min(1).max(1_000),
  startingQty: quantity,
  endingCount: quantity.nullable(),
  active: z.boolean(),
  sortOrder: z.number().int().min(0).max(100_000),
  // null: pick an icon from the item's name and category.
  icon: z.enum(ITEM_ICONS).nullable(),
};

export const itemCreateSchema = z.object({
  ...itemFields,
  startingQty: itemFields.startingQty.default(0),
  endingCount: itemFields.endingCount.default(null),
  active: itemFields.active.default(true),
  sortOrder: itemFields.sortOrder.default(0),
  icon: itemFields.icon.default(null),
});

// No defaults here: a partial update must never reset fields it didn't send.
export const itemUpdateSchema = z
  .object(itemFields)
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");

/** Uploaded item photos: the Content-Type header, checked against the bytes (sniffImageType). */
export const imageTypeSchema = z.enum(["image/jpeg", "image/png", "image/webp"]);
/** The browser shrinks photos to tens of KB; this cap leaves plenty of room. */
export const MAX_IMAGE_BYTES = 256 * 1024;

export type ImageType = z.infer<typeof imageTypeSchema>;
export type EventUpdateInput = z.infer<typeof eventUpdateSchema>;
export type PinCreateInput = z.infer<typeof pinCreateSchema>;
export type SaleInput = z.infer<typeof saleSchema>;
export type ItemCreateInput = z.infer<typeof itemCreateSchema>;
export type ItemUpdateInput = z.infer<typeof itemUpdateSchema>;
