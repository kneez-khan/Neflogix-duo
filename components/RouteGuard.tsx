"use client";
import { usePathname, useRouter } from "next/navigation";
import { useEffect } from "react";
import { useAuth } from "@/lib/auth";
import { canAccessRoute, homeFor } from "@/lib/rbac";
import { Skeleton } from "./ui";
import { PendingApproval } from "./PendingApproval";

/**
 * Client route guards:
 *  1. AuthGuard  — no valid session → /login?next=…  (middleware.ts already does this before render)
 *  2. RoleGuard  — role not allowed for the route → /unauthorized?from=…
 * These are UX conveniences. The API enforces both checks independently (lib/mock/server.ts mirrors this).
 */
export function RouteGuard({ children }: { children: React.ReactNode }) {
  const { session, ready } = useAuth();
  const pathname = usePathname(); const router = useRouter();
  const allowed = session && (pathname === "/unauthorized" || canAccessRoute(session.user.role, pathname));

  useEffect(() => {
    if (!ready) return;
    if (!session) {
      document.cookie = "mlg_auth=; Max-Age=0; Path=/; SameSite=Lax";
      void fetch("/api/v1/auth/logout", { method: "POST", credentials: "include" }).catch(() => {});
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
      return;
    }
    // Roles without a dashboard (warehouse / courier staff) land on their own home page instead of an error.
    if (!allowed) router.replace(pathname === "/dashboard" ? homeFor(session.user.role) : `/unauthorized?from=${encodeURIComponent(pathname)}`);
  }, [ready, session, allowed, pathname, router]);

  // A business the Super Admin hasn't approved gets no access to the app (the server enforces this too).
  if (ready && session && session.user.role !== "superadmin" && session.business.approval && session.business.approval !== "approved") return <PendingApproval />;
  if (!ready || !session || !allowed) return (
    <div style={{ display: "grid", placeItems: "center", minHeight: "100vh" }} aria-busy aria-label="Checking your session">
      <div style={{ width: 240, display: "grid", gap: 10 }}><Skeleton h={14} w="60%" /><Skeleton h={10} /><Skeleton h={10} w="80%" /></div>
    </div>
  );
  return <>{children}</>;
}
