import type { Metadata, Viewport } from "next";
import "./globals.css";
import "./theme.css";
import "./theme-dark-dash.css";
import "./notifications.css";
import "./notification-center.css";
import "./scanproof.css";
import "./topbar.css";
import "./architect.css";
import "./pwa-tour.css";
import "./design.css";
import { PwaManager } from "@/components/PwaManager";
import { THEME_BOOT } from "@/lib/theme-boot";
import { AuthProvider } from "@/lib/auth";
import { AppStateProvider } from "@/lib/app-state";

export const metadata: Metadata = {
  title: { default: "MarginX", template: "%s · MarginX" },
  description: "COD reconciliation and margin leak detection for e-commerce sellers.",
  applicationName: "MarginX",
  appleWebApp: { capable: true, title: "MarginX", statusBarStyle: "default" },
  formatDetection: { telephone: false },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#f6f5fc" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" data-theme="light" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: THEME_BOOT }} /></head>
      <body>
        <AuthProvider><AppStateProvider>{children}</AppStateProvider></AuthProvider>
        <PwaManager />
      </body>
    </html>
  );
}
