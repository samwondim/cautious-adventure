import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module: keep it out of the server bundle.
  serverExternalPackages: ['better-sqlite3'],
  // Tailwind v4 through the Turbopack loader (the Next 16 way, app/getting-started/css.md).
  turbopack: {
    rules: {
      '*.css': { loaders: ['@tailwindcss/turbopack'] },
    },
  },
  async redirects() {
    // The legacy cashier and kitchen pages moved to React routes (PORT_PLAN.md section 20). Old bookmarks and the
    // links on printed material keep working through a permanent redirect.
    return [
      { source: '/cashier.html', destination: '/cashier', permanent: true },
      { source: '/kds.html', destination: '/kds', permanent: true },
    ];
  },
  async rewrites() {
    return [
      // The legacy pages call `api/<name>.php`; serve those from the new handlers.
      { source: '/api/:name.php', destination: '/api/legacy/:name' },
      // The backup page links to this one, which sits outside `api/`.
      { source: '/backup_download.php', destination: '/api/legacy/backup_download' },
      // The legacy report, admin and backup URLs, kept working for the links in cashier.js and old bookmarks.
      // Next passes the query string (`?start=&end=&view=`) on to the destination.
      { source: '/report.html', destination: '/reports/daily' },
      { source: '/kds_report.html', destination: '/reports/kitchen' },
      { source: '/receipts_report.html', destination: '/reports/receipts' },
      { source: '/admin.html', destination: '/admin/staff' },
      { source: '/backup.html', destination: '/admin/backups' },
      // The public menu and the QR gate of the old site.
      { source: '/index.html', destination: '/menu' },
      { source: '/lock.html', destination: '/scan' },
    ];
  },
};

export default nextConfig;
