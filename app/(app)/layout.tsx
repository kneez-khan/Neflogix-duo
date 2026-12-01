"use client";
import { RouteGuard } from "@/components/RouteGuard";
import { Shell } from "@/components/Shell";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <RouteGuard><Shell>{children}</Shell></RouteGuard>;
}
