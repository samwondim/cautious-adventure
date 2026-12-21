/**
 * Business rules that were hard-coded in the legacy frontend, moved into data
 * (PORT_PLAN.md section 9). Values reproduce today's behaviour exactly.
 */

/** cashier.js CATEGORY_ORDER; other categories sort alphabetically after these. */
export const LEGACY_CATEGORY_ORDER = ['Chaofan', 'Hotdog & Steak', 'Drinks', 'Extras'] as const;

/** cashier.js: drinks are never sent to the kitchen screen. */
export const isDrinkCategory = (name: string): boolean => /drink|beverage/i.test(name);

export function orderCategories(names: Iterable<string>): { name: string; sortOrder: number; sendsToKitchen: boolean }[] {
  const rank = (n: string) => {
    const i = (LEGACY_CATEGORY_ORDER as readonly string[]).indexOf(n);
    return i === -1 ? LEGACY_CATEGORY_ORDER.length : i;
  };
  return [...new Set(names)]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map((name, i) => ({ name, sortOrder: i, sendsToKitchen: !isDrinkCategory(name) }));
}

/** New settings keys with their legacy behaviour. Imported legacy keys win if they exist. */
export const DEFAULT_SETTINGS: Record<string, unknown> = {
  // cashier.html custom-add buttons
  custom_items: [
    { name: 'Foil Paper', price_cents: 4000 },
    { name: 'Take-away Bag', price_cents: 3000 },
  ],
  // cashier.html pay options + isBankMethod()
  payment_methods: [
    { name: 'Cash', icon: 'assets/payment/cash.svg', needs_receipt: false },
    { name: 'Telebirr', icon: 'assets/payment/telebirr.jpg', needs_receipt: true },
    { name: 'CBE', icon: 'assets/payment/cbe.jpeg', needs_receipt: true },
    { name: 'Hiyaw', icon: 'assets/payment/hiyaw.svg', needs_receipt: true },
  ],
  // cashier.js REJECT_WINDOW_SECONDS
  reject_window_seconds: 300,
  // index.html footer and cashier/report currency labels
  business_profile: {
    name: 'Origin Restaurant',
    city: 'Addis Ababa',
    timezone: 'Africa/Addis_Ababa',
    currency: 'Br',
    phones: ['+251911778063', '+251963000231'],
    tiktok: 'https://www.tiktok.com/@originrestunant',
    instagram: null,
  },
};

/** Store values as legacy did: plain strings stay strings, everything else as JSON. */
export const encodeSetting = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value));
