/**
 * Alert sounds + preferences. Tones are synthesised with the Web Audio API
 * (no audio files). Each priority has a distinct, recognisable pattern:
 *   Low      – one soft chime
 *   Medium   – two-note rising chime
 *   High     – three quick rising beeps
 *   Critical – urgent alternating alarm, repeated twice
 * Browsers only allow audio after a user gesture, so the context is unlocked
 * on the first click/keypress anywhere in the app.
 */
import type { Priority } from "./types";

export const PRIORITIES: Priority[] = ["Critical", "High", "Medium", "Low"];
export const RANK: Record<Priority, number> = { Critical: 4, High: 3, Medium: 2, Low: 1 };
export const PRIORITY_TONE: Record<Priority, string> = { Critical: "crit", High: "neg", Medium: "warn", Low: "info" };

export interface AlertPrefs {
  sound: boolean; volume: number;          // 0–1
  soundMin: Priority;                     // play sounds for this priority and above
  popupMin: Priority;                     // show pop-up toasts for this priority and above
  criticalRepeat: boolean;                // repeat the Critical alarm until acknowledged (max 3×)
  quiet: boolean;                         // quiet hours: 22:00–08:00, only Critical makes a sound
}
export const DEFAULT_PREFS: AlertPrefs = { sound: true, volume: .6, soundMin: "Medium", popupMin: "Medium", criticalRepeat: true, quiet: false };
const KEY = "mx_alert_prefs";
const EVT = "mx-alert-prefs";

export function getPrefs(): AlertPrefs {
  try { return { ...DEFAULT_PREFS, ...JSON.parse(localStorage.getItem(KEY) || "{}") }; } catch { return DEFAULT_PREFS; }
}
export function setPrefs(p: Partial<AlertPrefs>) {
  const next = { ...getPrefs(), ...p };
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* storage blocked */ }
  window.dispatchEvent(new CustomEvent(EVT, { detail: next }));
  return next;
}
export function onPrefs(fn: (p: AlertPrefs) => void) {
  const h = (e: Event) => fn((e as CustomEvent<AlertPrefs>).detail);
  window.addEventListener(EVT, h); return () => window.removeEventListener(EVT, h);
}

let ctx: AudioContext | null = null;
function audio() {
  if (typeof window === "undefined") return null;
  if (!ctx) { const AC = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext; if (!AC) return null; ctx = new AC(); }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}
/** Call once on mount: unlocks audio on the first user gesture. */
export function primeAudio() {
  const go = () => { audio(); window.removeEventListener("pointerdown", go); window.removeEventListener("keydown", go); };
  window.addEventListener("pointerdown", go); window.addEventListener("keydown", go);
}

function tone(c: AudioContext, t: number, freq: number, dur: number, vol: number, type: OscillatorType = "sine", glideTo?: number) {
  const o = c.createOscillator(), g = c.createGain();
  o.type = type; o.frequency.setValueAtTime(freq, t);
  if (glideTo) o.frequency.exponentialRampToValueAtTime(glideTo, t + dur);
  g.gain.setValueAtTime(0.0001, t);
  g.gain.exponentialRampToValueAtTime(Math.max(0.0002, vol), t + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
  o.connect(g).connect(c.destination); o.start(t); o.stop(t + dur + 0.02);
}

const PATTERNS: Record<Priority, (c: AudioContext, t: number, v: number) => number> = {
  Low: (c, t, v) => { tone(c, t, 1046.5, .35, v * .35); tone(c, t, 2093, .25, v * .08); return .4; },
  Medium: (c, t, v) => { tone(c, t, 784, .22, v * .45); tone(c, t + .16, 1175, .32, v * .45); return .5; },
  High: (c, t, v) => { [880, 1175, 1568].forEach((f, i) => tone(c, t + i * .13, f, .12, v * .55, "triangle")); return .45; },
  Critical: (c, t, v) => { for (let i = 0; i < 4; i++) { tone(c, t + i * .22, i % 2 ? 740 : 1320, .18, v * .5, "square"); } return .9; },
};

/** Plays the pattern for a priority. `force` ignores mute/thresholds (used by Preview buttons). */
export function playAlert(p: Priority, opts: { force?: boolean; repeat?: number } = {}) {
  const prefs = getPrefs();
  if (!opts.force) {
    if (!prefs.sound || RANK[p] < RANK[prefs.soundMin]) return false;
    const h = new Date().getHours();
    if (prefs.quiet && (h >= 22 || h < 8) && p !== "Critical") return false;
  }
  const c = audio(); if (!c) return false;
  let t = c.currentTime + .02;
  const times = opts.repeat ?? (p === "Critical" && prefs.criticalRepeat && !opts.force ? 2 : 1);
  for (let i = 0; i < times; i++) t += PATTERNS[p](c, t, prefs.volume) + .25;
  return true;
}
