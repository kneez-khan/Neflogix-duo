"use client";
import { useEffect, useState } from "react";
import { Monitor, Moon, Sun } from "lucide-react";

export type ThemePref = "light" | "dark" | "system";
import { THEME_KEY as KEY } from "@/lib/theme-boot";

/** Applies a preference to <html data-theme>. "system" follows the OS setting. */
export function applyTheme(pref: ThemePref) {
  const dark = pref === "dark" || (pref === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.dataset.theme = dark ? "dark" : "light";
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", dark ? "#0b0d1a" : "#f6f5fc");
}


export function ThemeToggle({ className = "" }: { className?: string }) {
  const [pref, setPref] = useState<ThemePref>("system");
  useEffect(() => {
    let p: ThemePref = "system";
    try { p = (localStorage.getItem(KEY) as ThemePref) || "system"; } catch { /* storage blocked */ }
    setPref(p);
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const onChange = () => { let cur: ThemePref = "system"; try { cur = (localStorage.getItem(KEY) as ThemePref) || "system"; } catch { /* */ } if (cur === "system") applyTheme("system"); };
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const set = (p: ThemePref) => { setPref(p); try { localStorage.setItem(KEY, p); } catch { /* */ } applyTheme(p); };
  const opts: { v: ThemePref; icon: React.ReactNode; label: string }[] = [
    { v: "light", icon: <Sun size={15} />, label: "Light theme" }, { v: "dark", icon: <Moon size={15} />, label: "Dark theme" }, { v: "system", icon: <Monitor size={15} />, label: "Match system" },
  ];
  return (
    <div className={`theme-toggle ${className}`} role="group" aria-label="Colour theme">
      {opts.map(o => <button key={o.v} type="button" aria-pressed={pref === o.v} aria-label={o.label} title={o.label} onClick={() => set(o.v)}>{o.icon}</button>)}
    </div>
  );
}
