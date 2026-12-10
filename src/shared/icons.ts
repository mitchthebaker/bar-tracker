import type { Category } from "./categories";

/** Built-in item icons. The browser maps each key to a drawing (src/client/components/item-visual.tsx). */
export const ITEM_ICONS = [
  "beer",
  "wine",
  "wine-bottle",
  "cocktail",
  "water",
  "soda",
  "hot-drink",
  "milk",
  "cookie",
  "popcorn",
  "candy",
  "cake",
  "donut",
  "ice-cream",
  "sandwich",
  "pizza",
  "fruit",
  "food",
] as const;
export type ItemIcon = (typeof ITEM_ICONS)[number];

export const ICON_LABELS: Record<ItemIcon, string> = {
  beer: "Beer",
  wine: "Wine glass",
  "wine-bottle": "Wine bottle",
  cocktail: "Cocktail",
  water: "Water",
  soda: "Soda",
  "hot-drink": "Hot drink",
  milk: "Milk",
  cookie: "Cookie",
  popcorn: "Popcorn",
  candy: "Candy",
  cake: "Cake",
  donut: "Donut",
  "ice-cream": "Ice cream",
  sandwich: "Sandwich",
  pizza: "Pizza",
  fruit: "Fruit",
  food: "Food",
};

/** Matches any of the "|"-separated words, as whole words (\b misses accented letters like "rosé"). */
const words = (alternatives: string) => new RegExp(`(?<![\\p{L}\\p{N}])(?:${alternatives})(?![\\p{L}\\p{N}])`, "u");

// First match wins, so more specific words come first ("hot chocolate" is a
// hot drink, "chocolate bar" is candy).
const NAME_RULES: [RegExp, ItemIcon][] = [
  [words("beer|ale|lager|ipa|stout|porter|pilsner|seltzer"), "beer"],
  [words("wine|champagne|prosecco|cava|ros[eé]|sparkling|bubbly|merlot|cabernet|chardonnay|pinot|sauvignon"), "wine"],
  [words("cocktail|martini|margarita|spritz|mule|punch|mocktail|negroni|old fashioned"), "cocktail"],
  [words("hot chocolate|cocoa|coffee|espresso|latte|cappuccino|tea|chai|cider|mulled"), "hot-drink"],
  [words("water"), "water"],
  [words("soda|coke|cola|pop|sprite|lemonade|juice|tonic"), "soda"],
  [words("milk"), "milk"],
  [words("cookies?|brownies?|biscuits?"), "cookie"],
  [words("chips|crisps|popcorn|pretzels?|nuts|snack mix"), "popcorn"],
  [words("candy|candies|sweets|chocolate|gumm(y|ies)|lollipops?"), "candy"],
  [words("cake|cupcakes?|pie"), "cake"],
  [words("donuts?|doughnuts?"), "donut"],
  [words("ice cream|gelato|popsicles?"), "ice-cream"],
  [words("sandwich(es)?|wraps?|hot dogs?|burgers?"), "sandwich"],
  [words("pizza"), "pizza"],
  [words("fruit|apples?|oranges?|bananas?|grapes?"), "fruit"],
];

const CATEGORY_ICONS: Record<Category, ItemIcon> = { bar: "cocktail", hot: "hot-drink", snack: "food" };

/** The icon an item gets when none was chosen: from its name, else its category. */
export function guessIcon(name: string, category: Category): ItemIcon {
  const lower = name.toLowerCase();
  return NAME_RULES.find(([re]) => re.test(lower))?.[1] ?? CATEGORY_ICONS[category];
}
