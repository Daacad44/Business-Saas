import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const withNextIntl = createNextIntlPlugin("./src/i18n/request.ts");

const apiOrigin = process.env.API_ORIGIN ?? "http://localhost:4000";

const nextConfig: NextConfig = {
  output: "standalone",
  poweredByHeader: false,
  async rewrites() {
    return [
      {
        source: "/api/v1/:path*",
        destination: `${apiOrigin}/api/v1/:path*`,
      },
      {
        // The external API, so integrators can use the shop's own address too.
        source: "/api/ext/v1/:path*",
        destination: `${apiOrigin}/api/ext/v1/:path*`,
      },
    ];
  },
};

export default withNextIntl(nextConfig);
