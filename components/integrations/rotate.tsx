"use client";
import { useState } from "react";
import { useHubMutation, type Credentials, type IntegrationView } from "@/lib/integrations/client";
import { Button, Field, Modal } from "@/components/ui";
import { CredentialsReveal } from "./common";

/** Rotate a custom website's API key + secret, with an optional grace period for the old key. */
export function RotateModal({ i, base, onClose }: { i: Pick<IntegrationView, "id" | "name">; base: string; onClose: () => void }) {
  const { run, busy } = useHubMutation();
  const [grace, setGrace] = useState("24");
  const [res, setRes] = useState<{ credentials: Credentials; previousValidUntil: string | null } | null>(null);
  const [ack, setAck] = useState(false);
  if (res) return <Modal title="New credentials issued" sub={i.name} size="lg" onClose={() => { if (ack || confirm("Close without copying? The secret can't be shown again.")) onClose(); }}
    footer={<Button variant="primary" disabled={!ack} onClick={onClose}>Done</Button>}>
    <div style={{ display: "grid", gap: 12 }}>
      <CredentialsReveal c={res.credentials} appUrl={base} />
      <p className="muted" style={{ margin: 0, fontSize: 13 }}>{res.previousValidUntil ? `The previous key keeps working until ${new Date(res.previousValidUntil).toLocaleString()}. Deploy the new values before then.` : "The previous key was revoked immediately; requests using it now get 401."}</p>
      <label className="check"><input type="checkbox" checked={ack} onChange={e => setAck(e.target.checked)} />I've copied the new key and secret.</label>
    </div>
  </Modal>;
  return <Modal title="Rotate API credentials" sub={i.name} onClose={onClose}
    footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" loading={busy} onClick={async () => {
      const r = await run<{ credentials: Credentials; previousValidUntil: string | null }>("POST", `/integrations/${i.id}/rotate`, { graceHours: Number(grace) }, "Credentials rotated");
      if (r.ok) setRes(r.data);
    }}>Rotate now</Button></>}>
    <div style={{ display: "grid", gap: 12 }}>
      <p style={{ margin: 0, fontSize: 13.5 }}>A new API key and secret are generated and shown once. Rotate regularly, and immediately if a secret may have leaked.</p>
      <Field label="Keep the old key working for" htmlFor="grace" hint="A grace period lets you deploy the new values without downtime. Choose “Revoke immediately” if the key leaked.">
        <select id="grace" className="select" value={grace} onChange={e => setGrace(e.target.value)}>
          <option value="0">Revoke immediately</option><option value="1">1 hour</option><option value="24">24 hours</option><option value="72">3 days</option><option value="168">7 days</option>
        </select>
      </Field>
    </div>
  </Modal>;
}
