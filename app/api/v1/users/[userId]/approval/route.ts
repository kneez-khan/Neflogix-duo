import { NextRequest, NextResponse } from "next/server";
import { approvePortalUser, getRegisteredUserById } from "@/lib/server/db";
import { apiError, authenticateRequest } from "@/lib/server/security";

export const runtime = "nodejs";

/** A business Admin approves a pending team account before it can sign in. */
export async function POST(req: NextRequest, { params }: { params: Promise<{ userId: string }> }) {
  const admin = authenticateRequest(req);
  if (!admin) return apiError(401, "UNAUTHENTICATED", "Sign in to continue.");
  if (admin.role !== "admin") return apiError(403, "FORBIDDEN", "Only a Business Admin can approve team accounts.");

  const { userId } = await params;
  // Demo/admin accounts predate the local directory and use the same default workspace name.
  const businessName = getRegisteredUserById(admin.id)?.businessName || "Zarqa Living";
  const user = approvePortalUser(userId, businessName);
  if (!user) return apiError(404, "NOT_FOUND", "Pending team account not found in your business.");
  return NextResponse.json({ user });
}
