/**
 * Release notes shown in the "New version available" bar and the What's new sheet.
 * When you ship a feature: bump `version` in package.json and add an entry at the TOP of RELEASES.
 * Every deploy also gets a unique build id, so the update prompt fires even without a version bump.
 */
export const APP_VERSION = process.env.NEXT_PUBLIC_APP_VERSION ?? "0.0.0";
export const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? "dev";

export interface Release { version: string; date: string; title: string; items: { tag: "New" | "Improved" | "Fixed"; text: string }[] }

export const RELEASES: Release[] = [
  {
    version: "0.4.0", date: "2026-12-02", title: "Installable app, guided tour and lighter photos",
    items: [
      { tag: "New", text: "Install MarginX as an app on desktop and phone. It opens in its own window and still loads when you're offline." },
      { tag: "New", text: "A guided tour of every section. Start it any time from your profile menu." },
      { tag: "New", text: "You're told when a new version is ready and can update in one tap." },
      { tag: "Improved", text: "Proof photos upload up to 3x smaller with the same sharpness, so scanning on mobile data is faster." },
      { tag: "Improved", text: "Redesigned top bar, notification centre and alert pop-ups." },
    ],
  },
];
export const LATEST = RELEASES[0];
