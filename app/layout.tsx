import type { Metadata, Viewport } from "next";
import "./globals.css";
import { AuthProvider } from "@/lib/auth";
import { AppStateProvider } from "@/lib/app-state";

export const metadata: Metadata = {
  title: { default: "Margin Leak Guard", template: "%s · Margin Leak Guard" },
  description: "COD reconciliation and margin leak detection for e-commerce sellers.",
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: "#0f1629" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <AuthProvider><AppStateProvider>{children}</AppStateProvider></AuthProvider>
      </body>
    </html>
  );
}
