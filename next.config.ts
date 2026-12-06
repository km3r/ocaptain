import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  cacheComponents: true,
  // End-to-end tests build into their own folder (scripts/e2e-server.mts), next to a running `next dev`.
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  /**
   * Security headers everywhere (M5). Player links (ADR 0008), co-captain
   * invites and calendar feeds (ADR 0011) and shared RSVP links (ADR 0013)
   * carry their credential in the path, so /p/*, /join/*, /cal/* and /r/* also stay out of Referer headers,
   * search engines and shared caches. For the same key, the later rule wins.
   */
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          // No framing (clickjacking on consent and confirm screens); no plugins; no <base> tricks.
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'; object-src 'none'; base-uri 'self'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
          ...(process.env.NODE_ENV === "production"
            ? [{ key: "Strict-Transport-Security", value: "max-age=31536000; includeSubDomains" }]
            : []),
        ],
      },
      {
        // Always check for a new service worker; it may only touch this origin.
        source: "/sw.js",
        headers: [
          { key: "Cache-Control", value: "no-cache, no-store, must-revalidate" },
          { key: "Content-Type", value: "application/javascript; charset=utf-8" },
          { key: "Content-Security-Policy", value: "default-src 'self'; script-src 'self'" },
        ],
      },
      ...["/p/:path*", "/join/:path*", "/cal/:path*", "/r/:path*"].map((source) => ({
        source,
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
          { key: "Cache-Control", value: "private, no-store" },
        ],
      })),
    ];
  },
  partialPrefetching: true,
  experimental: {
    /**
     * Keep a visited page in the browser for 30s, so going back to a tab is
     * instant instead of a fresh server render. Every write already clears it
     * (`revalidatePath("/", "layout")` in write() and the crew switch), so this
     * only delays changes made elsewhere (a co-captain, an agent, a player link).
     */
    staleTimes: { dynamic: 30 },
  },
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
