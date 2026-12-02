/** @type {import('next').NextConfig} */
import { readFileSync } from "node:fs";
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8"));

const nextConfig = {
  // Baked into the client bundle and /sw.js: a new build id makes installed apps show "Update available".
  env: { NEXT_PUBLIC_APP_VERSION: pkg.version, NEXT_PUBLIC_BUILD_ID: process.env.BUILD_ID || `${pkg.version}-${Date.now().toString(36)}` },
  reactStrictMode: true,
  // Lets a verification build run beside a dev server without sharing .next
  distDir: process.env.NEXT_DIST_DIR || ".next",
  poweredByHeader: false,
  // The Phase 2 architecture page is a static document served from /public.
  async rewrites() {
    return [{ source: "/architecture", destination: "/architecture/index.html" }];
  },
  async headers() {
    return [{
      source: "/:path*",
      headers: [
        { key: "X-Frame-Options", value: "DENY" },
        { key: "X-Content-Type-Options", value: "nosniff" },
        { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
      ],
    }];
  },
};
export default nextConfig;
