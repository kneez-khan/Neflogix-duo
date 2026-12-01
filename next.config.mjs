/** @type {import('next').NextConfig} */
const nextConfig = {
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
