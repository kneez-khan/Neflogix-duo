"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Lock } from "lucide-react";
import { useAuth } from "@/lib/auth";
import { ROLE_LABEL, ROUTE_ROLES } from "@/lib/rbac";

function Inner() {
  const from = useSearchParams().get("from") ?? "";
  const { session } = useAuth();
  const key = Object.keys(ROUTE_ROLES).find(k => from.startsWith(k));
  return (
    <div className="card" style={{ maxWidth: 560, margin: "40px auto" }}>
      <div className="state err">
        <div className="ic"><Lock size={22} /></div>
        <h3>You don’t have access to this page</h3>
        <p>Your role <b>{session ? ROLE_LABEL[session.user.role] : ""}</b> can’t open <span className="mono">{from || "this page"}</span>.
          {key && <> It is available to: {ROUTE_ROLES[key].map(r => ROLE_LABEL[r]).join(", ")}.</>} Ask an Admin if you need access.</p>
        <Link href="/dashboard" className="btn primary" style={{ marginTop: 8 }}>Back to overview</Link>
      </div>
    </div>
  );
}
export default function Unauthorized() { return <Suspense><Inner /></Suspense>; }
