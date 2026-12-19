import type { NextConfig } from "next";

// The GBZ Chat web app is a static ES-module application living in /public.
// Serve it at the site root inside this preview runtime.
const nextConfig: NextConfig = {
  async rewrites() {
    return {
      beforeFiles: [{ source: "/", destination: "/index.html" }],
      afterFiles: [],
      fallback: [],
    };
  },
  async headers() {
    return [
      {
        source: "/service-worker.js",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
      {
        source: "/index.html",
        headers: [{ key: "Cache-Control", value: "no-cache" }],
      },
    ];
  },
};

export default nextConfig;
