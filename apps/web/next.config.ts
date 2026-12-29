import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  async rewrites() {
    if (process.env.NEXT_PUBLIC_TEAMFLOW_MODE !== "demo") return [];
    const api = process.env.TEAMFLOW_INTERNAL_API_URL || process.env.NEXT_PUBLIC_API_URL;
    if (!api) throw new Error("Set the demo API origin");
    return [{ source: "/api/auth/:path*", destination: api + "/api/auth/:path*" }];
  }
};
export default config;
