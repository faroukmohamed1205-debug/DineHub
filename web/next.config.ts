import type { NextConfig } from "next";

const upstream = process.env.DINEHUB_API_ORIGIN ?? "http://127.0.0.1:3000";

const config: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/live", destination: new URL("/v1/ws", upstream).href }];
  },
};

export default config;
