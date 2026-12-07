import type { MenuItem } from "../shared/types";

export const MAX_QTY = 99;

export interface CartLine {
  item: MenuItem;
  qty: number;
}

/** In-memory cart for the sale currently being rung up. */
export class Cart {
  private lines = new Map<number, CartLine>();

  add(item: MenuItem): void {
    const line = this.lines.get(item.id);
    if (line) line.qty = Math.min(MAX_QTY, line.qty + 1);
    else this.lines.set(item.id, { item, qty: 1 });
  }

  remove(itemId: number): void {
    const line = this.lines.get(itemId);
    if (!line) return;
    if (line.qty <= 1) this.lines.delete(itemId);
    else line.qty -= 1;
  }

  qtyOf(itemId: number): number {
    return this.lines.get(itemId)?.qty ?? 0;
  }

  clear(): void {
    this.lines.clear();
  }

  /** Re-points lines at fresh item data and drops items no longer sold. */
  sync(items: MenuItem[]): void {
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const [id, line] of this.lines) {
      const fresh = byId.get(id);
      if (fresh) line.item = fresh;
      else this.lines.delete(id);
    }
  }

  get isEmpty(): boolean {
    return this.lines.size === 0;
  }

  get items(): CartLine[] {
    return [...this.lines.values()];
  }

  get count(): number {
    return this.items.reduce((sum, l) => sum + l.qty, 0);
  }

  get totalCents(): number {
    return this.items.reduce((sum, l) => sum + l.item.priceCents * l.qty, 0);
  }

  toPayload(): { itemId: number; qty: number }[] {
    return this.items.map((l) => ({ itemId: l.item.id, qty: l.qty }));
  }
}
