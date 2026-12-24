import type { NextConfig } from "next";

const upstream = process.env.DINEHUB_API_ORIGIN ?? "http://127.0.0.1:3000";

const config: NextConfig = {
  output: process.env.DINEHUB_STANDALONE === "1" ? "standalone" : undefined,
  poweredByHeader: false,
  async rewrites() {
    return [
      { source: "/live", destination: new URL("/v1/ws", upstream).href },
      { source: "/assets/:path*", destination: new URL("/assets/:path*", upstream).href },
    ];
  },
};

export default config;
