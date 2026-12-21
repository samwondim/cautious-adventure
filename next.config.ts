import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  // better-sqlite3 is a native module: keep it out of the server bundle.
  serverExternalPackages: ['better-sqlite3'],
  // The legacy pages call `api/<name>.php`; serve those from the new handlers.
  async rewrites() {
    return [{ source: '/api/:name.php', destination: '/api/legacy/:name' }];
  },
};

export default nextConfig;
