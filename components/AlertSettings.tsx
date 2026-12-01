"use client";
import { useEffect, useState } from "react";
import { BellRing, Moon, Play, Send, Volume1, Volume2 } from "lucide-react";
import { DEFAULT_PREFS, getPrefs, onPrefs, playAlert, PRIORITIES, PRIORITY_TONE, setPrefs, type AlertPrefs } from "@/lib/alerts";
import { useMutation } from "@/lib/app-state";
import type { Priority } from "@/lib/types";
import { Card, Switch } from "./ui";

const DESC: Record<Priority, string> = {
  Critical: "Duplicate charges, brute-force sign-ins. Urgent alarm; stays on screen until acknowledged.",
  High: "Overdue settlements, high-severity variances, failed sign-ins.",
  Medium: "Weight disputes, blocked actions, role changes, write-offs.",
  Low: "Imported batches, recoveries, team updates.",
};

export function AlertSettings() {
  const [p, setP] = useState<AlertPrefs>(DEFAULT_PREFS);
  useEffect(() => { setP(getPrefs()); return onPrefs(setP); }, []);
  const { run, busy } = useMutation();
  const update = (x: Partial<AlertPrefs>) => setP(setPrefs(x));
  const sel = (key: "soundMin" | "popupMin") => (
    <select className="select" style={{ width: 170 }} value={p[key]} onChange={e => update({ [key]: e.target.value as Priority })} aria-label={key === "soundMin" ? "Play sound for" : "Show pop-up for"}>
      {PRIORITIES.map(x => <option key={x} value={x}>{x === "Low" ? "All priorities" : `${x}${x === "Critical" ? " only" : " and above"}`}</option>)}
    </select>
  );

  return (
    <div className="stack">
      <Card title="Alert priorities & sounds" sub="Each priority has its own sound. Preview them, then choose what should make a noise." actions={<Switch checked={p.sound} onChange={v => update({ sound: v })} label="Sound alerts" />}>
        <div className="prio-grid">
          {PRIORITIES.map(x => <div key={x} className={`prio-card p-${PRIORITY_TONE[x]}`}>
            <div className="prio-card-top"><span className={`prio prio-${PRIORITY_TONE[x]}`}><i />{x}</span>
              <button className="btn sm" onClick={() => playAlert(x, { force: true })} aria-label={`Preview ${x} sound`}><Play size={13} />Preview</button></div>
            <p>{DESC[x]}</p>
            <button className="btn ghost sm" disabled={busy} onClick={() => run("POST", "/notifications/test", { priority: x }, `${x} test alert sent`)}><Send size={13} />Send test alert</button>
          </div>)}
        </div>
      </Card>

      <Card title="Delivery rules">
        <div className="pref-row"><div><b>Play sound for</b><span>Lower priorities stay silent but still appear in the bell.</span></div>{sel("soundMin")}</div>
        <div className="pref-row"><div><b>Show pop-up for</b><span>Pop-ups appear top-right and auto-hide, except Critical.</span></div>{sel("popupMin")}</div>
        <div className="pref-row"><div><b>Volume</b><span>{Math.round(p.volume * 100)}%</span></div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}><Volume1 size={16} className="muted" />
            <input type="range" className="range" min={0} max={1} step={0.05} value={p.volume} onChange={e => update({ volume: Number(e.target.value) })} aria-label="Alert volume" />
            <Volume2 size={16} className="muted" /></div></div>
        <div className="pref-row"><div><b><BellRing size={14} style={{ verticalAlign: -2 }} /> Repeat Critical alarm</b><span>Plays the Critical alarm twice so it is not missed.</span></div><Switch checked={p.criticalRepeat} onChange={v => update({ criticalRepeat: v })} label="Repeat critical alarm" /></div>
        <div className="pref-row"><div><b><Moon size={14} style={{ verticalAlign: -2 }} /> Quiet hours (22:00–08:00)</b><span>Only Critical alerts make a sound at night.</span></div><Switch checked={p.quiet} onChange={v => update({ quiet: v })} label="Quiet hours" /></div>
        <p className="faint" style={{ fontSize: 12.5, margin: "12px 0 0" }}>Saved in this browser. Browsers only play sound after you have clicked somewhere on the page once.</p>
      </Card>
    </div>
  );
}
