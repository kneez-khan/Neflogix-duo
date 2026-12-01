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
  "/settings": ["admin", "finance", "ops", "viewer"],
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

export const can = (role: Role | undefined, a: Action) => !!role && ACTIONS[a].includes(role);

export function canAccessRoute(role: Role | undefined, pathname: string) {
  if (!role) return false;
  const key = Object.keys(ROUTE_ROLES).find(k => pathname === k || pathname.startsWith(k + "/"));
  return key ? ROUTE_ROLES[key].includes(role) : true;
}

export const ROLE_LABEL: Record<Role, string> = { admin: "Admin", finance: "Finance Manager", ops: "Operations", viewer: "Viewer" };
