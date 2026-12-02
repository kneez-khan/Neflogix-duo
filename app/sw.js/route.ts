/**
 * Service worker, served from /sw.js with the build id baked in. Each deploy changes the
 * script's bytes, the browser installs it as a "waiting" worker, and PwaManager shows the
 * "New version available" bar. The worker only activates when the user taps Update.
 *
 * Caching:
 *   /_next/static/*  cache-first (content-hashed, immutable)
 *   images/fonts     stale-while-revalidate
 *   pages            network-first, cached copy or /offline.html when offline
 *   /api/*           never cached (auth + live financial data)
 */
export const dynamic = "force-static";

const BUILD = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";
const VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";

const sw = (build: string, version: string) => `
const BUILD = ${JSON.stringify(build)}, VERSION = ${JSON.stringify(version)};
const STATIC = "mx-static-" + BUILD, PAGES = "mx-pages-" + BUILD, MEDIA = "mx-media-v1";
const PRECACHE = ["/offline.html", "/icons/icon-192.png", "/brand/marginx-mark.webp", "/brand/marginx-mark-dark.webp"];

self.addEventListener("install", e => { e.waitUntil(caches.open(STATIC).then(c => c.addAll(PRECACHE))); });
self.addEventListener("activate", e => {
  e.waitUntil((async () => {
    const keep = new Set([STATIC, PAGES, MEDIA]);
    for (const k of await caches.keys()) if (k.startsWith("mx-") && !keep.has(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});
self.addEventListener("message", e => {
  if (e.data === "SKIP_WAITING") self.skipWaiting();
  if (e.data === "VERSION") e.source && e.source.postMessage({ type: "VERSION", build: BUILD, version: VERSION });
});

self.addEventListener("fetch", e => {
  const req = e.request; if (req.method !== "GET") return;
  const url = new URL(req.url); if (url.origin !== location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname === "/sw.js") return;

  if (url.pathname.startsWith("/_next/static/")) {
    e.respondWith(caches.open(STATIC).then(async c => (await c.match(req)) || fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; })));
    return;
  }
  if (req.destination === "image" || req.destination === "font" || /\\.(webp|png|jpe?g|svg|ico|woff2?)$/.test(url.pathname)) {
    e.respondWith(caches.open(MEDIA).then(async c => {
      const hit = await c.match(req);
      const net = fetch(req).then(r => { if (r.ok) c.put(req, r.clone()); return r; }).catch(() => hit);
      return hit || net;
    }));
    return;
  }
  if (req.mode === "navigate") {
    e.respondWith((async () => {
      try { const r = await fetch(req); if (r.ok) (await caches.open(PAGES)).put(req, r.clone()); return r; }
      catch { return (await caches.match(req)) || (await caches.match("/offline.html")); }
    })());
  }
});
`;

export function GET() {
  return new Response(sw(BUILD, VERSION), {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      "Cache-Control": "no-cache, no-store, must-revalidate",
      "Service-Worker-Allowed": "/",
    },
  });
}
