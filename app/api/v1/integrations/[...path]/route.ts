/** MarginX Integration Hub API. Routing and all security live in lib/server/integrations/router.ts. */
import type { NextRequest } from "next/server";
import { dispatch } from "@/lib/server/integrations/router";

export const runtime = "nodejs";        // node:sqlite + node:crypto
export const dynamic = "force-dynamic";

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: NextRequest, ctx: Ctx) => dispatch(req, (await ctx.params).path ?? []);
export { handle as GET, handle as POST, handle as PATCH, handle as PUT, handle as DELETE };
