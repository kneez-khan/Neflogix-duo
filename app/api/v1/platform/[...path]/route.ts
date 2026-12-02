/**
 * Platform administration API (single Super Admin).
 *   GET  /api/v1/platform/my-status                 any signed-in user (also pending/rejected owners)
 *   GET  /api/v1/platform/businesses?status=        Super Admin
 *   POST /api/v1/platform/businesses/:key/decide    Super Admin · {decision:"approved"|"rejected", reason}
 *   GET  /api/v1/platform/audit                     Super Admin
 */
import { NextRequest } from "next/server";
import { z } from "zod";
import { approvalOf, decide, listApprovals, listPlatformAudit } from "@/lib/server/approvals";
import { apiError, apiOk, authenticateToken } from "@/lib/server/security";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const DecideBody = z.object({ decision: z.enum(["approved", "rejected"]), reason: z.string().trim().max(500).default("") })
  .refine(v => v.decision === "approved" || v.reason.length >= 5, { message: "Give the business owner a reason (at least 5 characters).", path: ["reason"] });

type Ctx = { params: Promise<{ path: string[] }> };
async function handle(req: NextRequest, ctx: Ctx) {
  const [a, b, c] = (await ctx.params).path ?? [];
  const user = authenticateToken(req);
  if (!user) return apiError(401, "UNAUTHENTICATED", "Sign in to continue.");

  if (req.method === "GET" && a === "my-status") {
    const s = approvalOf(user.id);
    return apiOk({ approval: s.status, reason: s.reason, businessName: s.businessName });
  }
  if (user.role !== "superadmin") return apiError(403, "FORBIDDEN", "Only the platform Super Admin can do this.");
  const ip = (req.headers.get("x-forwarded-for") ?? "").split(",")[0].trim() || null;

  if (req.method === "GET" && a === "businesses" && !b) {
    const st = req.nextUrl.searchParams.get("status") ?? undefined;
    return apiOk(listApprovals(st && ["pending", "approved", "rejected"].includes(st) ? st : undefined));
  }
  if (req.method === "POST" && a === "businesses" && b && c === "decide") {
    let json: unknown; try { json = JSON.parse(await req.text() || "{}"); } catch { return apiError(400, "INVALID_JSON", "Request body must be valid JSON."); }
    const p = DecideBody.safeParse(json);
    if (!p.success) return apiError(400, "VALIDATION_ERROR", p.error.issues[0]?.message ?? "Invalid request.", { [String(p.error.issues[0]?.path[0] ?? "reason")]: p.error.issues[0]?.message ?? "" });
    const r = decide(b, p.data.decision, p.data.reason, user.email, ip);
    return r.ok ? apiOk(r.row) : apiError(r.code === "NOT_FOUND" ? 404 : 422, r.code, r.message);
  }
  if (req.method === "GET" && a === "audit") return apiOk(listPlatformAudit());
  return apiError(404, "NOT_FOUND", "Not found.");
}
export { handle as GET, handle as POST };
