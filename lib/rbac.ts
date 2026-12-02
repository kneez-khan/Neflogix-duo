import type { Role } from "./types";

/** Route → roles allowed (mirrors README §4 / ARCHITECTURE §7). UI convenience only; the API re-checks. */
export const ROUTE_ROLES: Record<string, Role[]> = {
  "/dashboard": ["admin", "finance", "ops", "viewer"],
  "/orders": ["admin", "finance", "ops", "viewer"],
  "/couriers": ["admin", "finance", "ops", "viewer"],
  "/settlements": ["admin", "finance", "ops", "viewer"],
  "/reconciliation": ["admin", "finance", "ops", "viewer"],
  "/returns": ["admin", "finance", "ops", "viewer"],
  "/expenses": ["admin", "finance", "viewer"],
  "/profit": ["admin", "finance", "viewer"],
  "/discrepancies": ["admin", "finance", "ops", "viewer"],
  "/reports": ["admin", "finance", "ops", "viewer"],
  "/team": ["admin"],
  "/audit": ["admin", "finance"],
  "/settings": ["admin", "finance", "ops", "viewer", "warehouse", "courier"],
  // ScanProof (longest matching prefix wins; the API re-checks every action)
  "/platform": [], // Super Admin only (canAccessRoute lets superadmin through)
  "/scanproof": ["admin", "finance", "ops", "viewer", "warehouse", "courier"],
  "/scanproof/qr": ["admin", "ops", "warehouse"],
  "/scanproof/labels": ["admin", "ops", "warehouse"],
  "/scanproof/scan": ["admin", "ops", "warehouse", "courier"],
  "/scanproof/gallery": ["admin", "finance", "ops", "warehouse", "courier"],
  "/scanproof/disputes": ["admin", "finance", "ops"],
  "/scanproof/history": ["admin", "finance", "ops", "warehouse", "courier"],
  "/scanproof/analytics": ["admin", "finance", "ops", "viewer"],
  "/scanproof/settings": ["admin"],
  // Integration Hub (server re-checks: view = admin/finance/ops, manage = admin)
  "/integrations": ["admin", "finance", "ops"],
  "/integrations/connect": ["admin"],
  "/integrations/credentials": ["admin"],
  "/integrations/settings": ["admin", "finance", "ops"],
  "/scanproof/parcels": ["admin", "finance", "ops", "viewer", "warehouse", "courier"],
  "/scanproof/timeline": ["admin", "finance", "ops", "viewer", "warehouse", "courier"],
};

export type Action =
  | "courier:manage" | "import" | "recon:run" | "discrepancy:act" | "discrepancy:resolve"
  | "expense:create" | "user:manage" | "business:edit" | "report:margin";

const ACTIONS: Record<Action, Role[]> = {
  "courier:manage": ["admin", "finance"],
  "import": ["admin", "finance", "ops"],
  "recon:run": ["admin", "finance", "ops"],
  "discrepancy:act": ["admin", "finance", "ops"],
  "discrepancy:resolve": ["admin", "finance"],
  "expense:create": ["admin", "finance"],
  "user:manage": ["admin"],
  "business:edit": ["admin"],
  "report:margin": ["admin", "finance", "viewer"],
};

export const can = (role: Role | undefined, a: Action) => !!role && (role === "superadmin" || ACTIONS[a].includes(role));

export function canAccessRoute(role: Role | undefined, pathname: string) {
  if (!role) return false;
  if (role === "superadmin") return true; // the single platform owner can open every page
  const key = routeKey(pathname);
  return key ? ROUTE_ROLES[key].includes(role) : true;
}
/** Longest registered route prefix that matches the path. */
export function routeKey(pathname: string) {
  return Object.keys(ROUTE_ROLES).filter(k => pathname === k || pathname.startsWith(k + "/")).sort((a, b) => b.length - a.length)[0];
}
/** Landing page after sign-in for each role. */
export const homeFor = (role: Role | undefined) => role === "superadmin" ? "/platform" : role === "warehouse" || role === "courier" ? "/scanproof/scan" : "/dashboard";

export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", finance: "Finance Manager", ops: "Operations", viewer: "Viewer", warehouse: "Warehouse Staff", courier: "Courier Staff", superadmin: "Super Admin" };
