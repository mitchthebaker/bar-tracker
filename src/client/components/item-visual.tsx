import { useState } from "react";
import { cn } from "cn";
import {
  Apple,
  Beer,
  BottleWine,
  CakeSlice,
  Candy,
  Coffee,
  Cookie,
  CupSoda,
  Donut,
  GlassWater,
  IceCreamCone,
  Martini,
  Milk,
  Pizza,
  Popcorn,
  Sandwich,
  Utensils,
  Wine,
  type LucideIcon,
} from "lucide-react";
import { guessIcon, type ItemIcon } from "../../shared/icons";
import type { ItemPicture } from "../../shared/types";

export const ICON_COMPONENTS: Record<ItemIcon, LucideIcon> = {
  beer: Beer,
  wine: Wine,
  "wine-bottle": BottleWine,
  cocktail: Martini,
  water: GlassWater,
  soda: CupSoda,
  "hot-drink": Coffee,
  milk: Milk,
  cookie: Cookie,
  popcorn: Popcorn,
  candy: Candy,
  cake: CakeSlice,
  donut: Donut,
  "ice-cream": IceCreamCone,
  sandwich: Sandwich,
  pizza: Pizza,
  fruit: Apple,
  food: Utensils,
};

/** The photo's URL; the version makes each upload a new URL, so it can be cached for good. */
export const itemImageUrl = (id: number, version: string) => `/api/items/${id}/image?v=${encodeURIComponent(version)}`;

/**
 * An item's uploaded photo, or its icon when it has none (or the photo fails to
 * load). Decorative: the item's name is always shown next to it.
 */
export function ItemVisual({ item, className }: { item: ItemPicture; className?: string }) {
  const [failed, setFailed] = useState<string | null>(null);
  const src = item.imageVersion && itemImageUrl(item.id, item.imageVersion);
  if (src && failed !== src) {
    return (
      <img
        src={src}
        alt=""
        data-part="photo"
        draggable={false}
        onError={() => setFailed(src)}
        className={cn("bg-muted object-cover", className)}
      />
    );
  }
  const Icon = ICON_COMPONENTS[item.icon ?? guessIcon(item.name, item.category)];
  return (
    <span
      data-part="icon"
      data-icon={item.icon ?? guessIcon(item.name, item.category)}
      aria-hidden="true"
      className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}
    >
      <Icon className="size-1/2 max-h-9 max-w-9" strokeWidth={1.75} />
    </span>
  );
}
