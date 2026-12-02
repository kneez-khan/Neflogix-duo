import { NextRequest, NextResponse } from "next/server";
import { approvalOf } from "@/lib/server/approvals";
import { upsertExternalPortalUser } from "@/lib/server/db";
import { authenticateToken, issueSignedToken } from "@/lib/server/security";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServerClient } from "@/lib/supabase/server";
import type { Role } from "@/lib/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  let user = authenticateToken(req);
  let businessId = "biz_01";
  let businessName = "Zarqa Living";

  if (!user && isSupabaseConfigured()) {
    try {
      const supabase = await createSupabaseServerClient();
      const { data } = (await supabase?.auth.getUser()) ?? { data: { user: null } };
      if (data?.user) {
        const appMeta = (data.user.app_metadata ?? {}) as Record<string, string>;
        const userMeta = (data.user.user_metadata ?? {}) as Record<string, string>;
        const role = (["admin", "finance", "ops", "viewer", "warehouse", "courier"].includes(appMeta.role)
          ? appMeta.role
          : "admin") as Role;
        businessId = appMeta.business_id || "biz_01";
        businessName = userMeta.business_name || "Zarqa Living";
        user = {
          id: data.user.id,
          name: userMeta.name || data.user.email?.split("@")[0] || "User",
          email: data.user.email || "",
          role,
        };
        upsertExternalPortalUser({
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role as Exclude<Role, "superadmin">,
          businessName,
        });
      }
    } catch {
      /* ignore */
    }
  }

  if (!user) {
    return NextResponse.json({ session: null }, { status: 401 });
  }

  const approval = approvalOf(user.id);
  const { token, expiresAt } = issueSignedToken(user.id, 2 * 3600_000);
  return NextResponse.json({
    session: {
      token,
      expiresAt,
      user,
      business: {
        id: user.role === "superadmin" ? "platform" : businessId,
        name: approval.businessName ?? businessName,
        approval: approval.status,
        approvalReason: approval.reason,
      },
    },
  });
}
