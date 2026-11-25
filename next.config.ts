import type { NextConfig } from 'next';

// Standard Next.js Node.js server runtime (`next build` + `next start`), Req 1.9, 1.12, 1.14.
// No `output: "export"` and no rewrites: every route is rendered on the server.
const nextConfig: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  typedRoutes: true,
};

export default nextConfig;
