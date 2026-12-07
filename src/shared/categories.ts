export const CATEGORIES = ["bar", "hot", "snack"] as const;
export type Category = (typeof CATEGORIES)[number];

export const CATEGORY_LABELS: Record<Category, string> = {
  bar: "Bar",
  hot: "Hot Drinks",
  snack: "Snacks",
};
