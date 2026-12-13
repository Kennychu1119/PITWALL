import type { NextConfig } from "next";
const privateFiles = [
  "./qa/**/*",
  "./local-data/**/*",
  "./artifacts/**/*",
  "./.env*",
];

const nextConfig: NextConfig = {
  env: {
    PITWALL_NETLIFY_BUILD: process.env.NETLIFY === "true" ? "1" : "0",
    PITWALL_INDEXABLE_BUILD: process.env.PITWALL_ALLOW_INDEXING === "1" && process.env.CONTEXT === "production" ? "1" : "0",
  },
  devIndicators: false,
  output: "standalone",
  outputFileTracingExcludes: { "/*": privateFiles, "next-server": privateFiles },
  poweredByHeader: false,
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "X-Frame-Options", value: "DENY" },
        { key: "Referrer-Policy", value: "no-referrer" },
        { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
      ],
    }];
  },
};
export default nextConfig;
