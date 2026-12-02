import { NextRequest } from "next/server";
import { getUsageAnalyticsSummary } from "@/lib/server/db";
import { apiOk, requireAuth, requireRole } from "@/lib/server/security";

export async function GET(req: NextRequest) {
  const auth = requireAuth(req);
  if ("error" in auth) return auth.error;
  const denied = requireRole(auth.user, ["admin"]);
  if (denied) return denied;

  return apiOk({ analytics: getUsageAnalyticsSummary() });
}
