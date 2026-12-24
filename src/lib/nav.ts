import type { StaffRole } from '../db/schema';

export type NavIcon = 'daily' | 'kitchen' | 'receipts' | 'staff' | 'backups' | 'qr' | 'cashier' | 'kds' | 'home';

export interface NavItem {
  label: string;
  href: string;
  icon: NavIcon;
  roles: readonly StaffRole[];
  /** Other words the global search finds this page by. */
  keywords?: readonly string[];
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ADMIN = ['admin'] as const;
const ADMIN_CASHIER = ['admin', 'cashier'] as const;

/** The sidebar (PORT_PLAN.md 18.3.1): grouped, and each role sees only what it may open. */
export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Reports',
    items: [
      { label: 'Daily', href: '/reports/daily', icon: 'daily', roles: ADMIN_CASHIER, keywords: ['sales', 'revenue', 'orders', 'tips', 'payments', 'totals', 'csv', 'today'] },
      { label: 'Kitchen', href: '/reports/kitchen', icon: 'kitchen', roles: ADMIN, keywords: ['prep time', 'cooking', 'removed items'] },
      { label: 'Receipts', href: '/reports/receipts', icon: 'receipts', roles: ADMIN, keywords: ['payment photos', 'bank', 'telebirr', 'cbe'] },
    ],
  },
  { label: 'People', items: [{ label: 'Staff and access', href: '/admin/staff', icon: 'staff', roles: ADMIN, keywords: ['users', 'accounts', 'pin', 'logins', 'waitresses', 'cashiers', 'people'] }] },
  {
    label: 'System',
    items: [
      { label: 'Backups', href: '/admin/backups', icon: 'backups', roles: ADMIN, keywords: ['restore', 'download', 'snapshot'] },
      { label: 'QR codes', href: '/admin/qr', icon: 'qr', roles: ADMIN, keywords: ['tables', 'guest menu', 'print'] },
    ],
  },
];

export const NAV_FOOTER: NavItem[] = [
  { label: 'Open cashier', href: '/cashier', icon: 'cashier', roles: ADMIN_CASHIER, keywords: ['register', 'point of sale', 'manual order', 'menu manager', 'payment'] },
  { label: 'Open kitchen screen', href: '/kds', icon: 'kds', roles: ADMIN, keywords: ['kitchen display', 'kds', 'tickets'] },
];

export function navFor(role: StaffRole): { groups: NavGroup[]; footer: NavItem[] } {
  const keep = (items: NavItem[]) => items.filter((i) => i.roles.includes(role));
  return {
    groups: NAV_GROUPS.map((g) => ({ ...g, items: keep(g.items) })).filter((g) => g.items.length > 0),
    footer: keep(NAV_FOOTER),
  };
}

export const ROLE_LABEL: Record<StaffRole, string> = { admin: 'Super Admin', cashier: 'Cashier', waitress: 'Waitress', kitchen: 'Kitchen' };
