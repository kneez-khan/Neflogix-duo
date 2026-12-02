"use client";
import { useState } from "react";
import { Check, Copy, ShieldAlert } from "lucide-react";
import { Segmented } from "@/components/ui";

/** Developer setup guide for custom websites. Every example signs requests server-side. */
export function DevGuide({ integrationId, base }: { integrationId: string; base: string }) {
  const [lang, setLang] = useState<"node" | "react" | "next" | "php">("node");
  const api = `${base.replace(/\/$/, "")}/api/v1/integrations`;
  return (
    <div className="ih-docs">
      <section>
        <h3>1 · Base URL and authentication</h3>
        <p>Base URL: <code>{api}</code></p>
        <p>Every request is sent <b>from your website's server</b> with four headers:</p>
        <table className="dt"><tbody>
          <tr><td><code>Authorization</code></td><td><code>Bearer &lt;MARGINX_API_KEY&gt;</code></td></tr>
          <tr><td><code>X-MarginX-Integration</code></td><td><code>{integrationId}</code></td></tr>
          <tr><td><code>X-MarginX-Timestamp</code></td><td>Current Unix time in seconds. Requests older than 5 minutes are rejected (replay protection).</td></tr>
          <tr><td><code>X-MarginX-Signature</code></td><td><code>v1=</code> + hex HMAC-SHA256 of <code>timestamp + "." + rawBody</code>, keyed with <code>MARGINX_API_SECRET</code>. For GET, rawBody is empty.</td></tr>
          <tr><td><code>Idempotency-Key</code> <span className="faint">(optional)</span></td><td>8–100 chars. Retrying with the same key and body returns the original response instead of repeating the action.</td></tr>
        </tbody></table>
        <div className="alert warn" style={{ marginTop: 10 }}><ShieldAlert size={16} style={{ flex: "none", marginTop: 2 }} /><span><b>Never call MarginX from browser code.</b> A React/Vue/static front-end must call <i>your own backend</i>, and only the backend talks to MarginX. Anything in browser JavaScript is visible to every visitor. Your business is identified by the API key; a <code>business_id</code> in the body is ignored.</span></div>
      </section>

      <section>
        <h3>2 · Endpoints</h3>
        <div className="table-scroll"><table className="dt"><thead><tr><th>Method</th><th>Path</th><th>Purpose</th></tr></thead><tbody>
          {[["POST", "/verify", "Confirm credentials. The first signed request marks the website Connected."],
            ["POST", "/orders", "Create or update one order (upsert by external_order_id). 201 imported · 200 updated or skipped."],
            ["POST", "/orders/bulk", "Up to 2,000 orders. Returns 202 with job_id; processed in the background."],
            ["GET", "/orders?updated_after=…&limit=…", "Orders MarginX holds for this website, with MarginX status."],
            ["POST", "/products", "Up to 1,000 products (upsert by external_product_id)."],
            ["GET", "/status", "Connection status, counts, last sync."],
            ["GET", "/sync-history?job_id=…", "Job progress and results (use for bulk imports)."],
            ["POST", "/webhooks", "Set the URL where MarginX sends you events: {url, events[]}."],
            ["POST", "/credentials/rotate", "Issue a new key and secret: {grace_hours: 0–168}. The old key keeps working during the grace period."],
            ["POST", "/disconnect", "Disconnect and revoke all keys."]].map(([m, p, d]) =>
            <tr key={p}><td><code>{m}</code></td><td><code>{p}</code></td><td>{d}</td></tr>)}
        </tbody></table></div>
      </section>

      <section>
        <h3>3 · Order format</h3>
        <Code lang="json" text={ORDER_JSON} />
        <ul>
          <li><b>Required:</b> <code>external_order_id</code>, <code>order_date</code>, <code>currency</code> (3-letter ISO), <code>total</code>, <code>items[]</code> with <code>name</code>, <code>quantity</code>, <code>unit_price</code>.</li>
          <li><code>total</code> is the final amount the customer pays, <i>including</i> shipping and <i>after</i> discounts. <code>shipping</code> and <code>discount</code> are stored for reference only and never added again.</li>
          <li>For unpaid cash-on-delivery orders, the amount to collect is <code>total</code> (or your explicit <code>cod_amount</code>). Prepaid and paid orders have nothing to collect.</li>
          <li>Your status is kept as <code>external_status</code>. In MarginX an imported order is only <b>Pending</b>, <b>In Transit</b> or <b>Cancelled</b>. Delivered and COD received are set only from courier settlement evidence, never by the website.</li>
          <li>Send <code>updated_at</code> on updates. A resend that is older than what MarginX already holds is ignored, and an identical resend is a no-op.</li>
          <li>Only the customer fields needed for COD delivery are kept (name, phone, city, address). Other fields, such as email, are discarded.</li>
          <li>Field names differ on your site? Map them under <b>Field mapping</b> (e.g. <code>website_order_id → external_order_id</code>).</li>
        </ul>
        <h4>Product format</h4>
        <Code lang="json" text={`{ "products": [ { "external_product_id": "P-1", "name": "Ceramic Mug", "sku": "MUG-01", "price": 1800, "cost_price": 820, "status": "active" } ] }`} />
        <p className="muted">Send <code>cost_price</code> only if you know your real unit cost. MarginX never assumes the selling price is the cost.</p>
      </section>

      <section>
        <h3>4 · Code examples</h3>
        <Segmented value={lang} onChange={setLang} options={[{ value: "node", label: "Node.js / Express" }, { value: "react", label: "React + backend" }, { value: "next", label: "Next.js" }, { value: "php", label: "PHP / Laravel" }]} />
        <div style={{ marginTop: 10 }}>
          {lang === "node" && <Code lang="js" text={NODE(api)} />}
          {lang === "react" && <><p className="muted">The browser calls <b>your</b> endpoint; your Express/Node backend (the Node.js example) adds the signature. No MarginX credential reaches the browser.</p><Code lang="jsx" text={REACT} /></>}
          {lang === "next" && <><p className="muted">Use a Route Handler or Server Action. They run on the server, so <code>process.env.MARGINX_API_SECRET</code> is never bundled to the client. Don't prefix it with <code>NEXT_PUBLIC_</code>.</p><Code lang="ts" text={NEXT(api)} /></>}
          {lang === "php" && <Code lang="php" text={PHP(api)} />}
        </div>
      </section>

      <section>
        <h3>5 · Receiving webhooks from MarginX</h3>
        <p>Set an endpoint with <code>POST /webhooks</code> or on the connection page. MarginX POSTs JSON events <code>order.imported</code>, <code>order.updated</code>, <code>order.cancelled</code> and <code>sync.failed</code>, signed the same way (<code>X-MarginX-Timestamp</code>, <code>X-MarginX-Signature</code>, <code>X-MarginX-Event</code>). Verify the signature, then reply <code>200 {`{"ok": true}`}</code> quickly. Test Connection sends a <code>test.ping</code> event. Failed deliveries are retried with exponential backoff, and each event has a unique <code>id</code> so you can ignore duplicates.</p>
        <Code lang="js" text={VERIFY} />
      </section>

      <section>
        <h3>6 · Errors and retries</h3>
        <div className="table-scroll"><table className="dt"><thead><tr><th>HTTP</th><th>code</th><th>Meaning · what to do</th></tr></thead><tbody>
          {[["400", "VALIDATION_ERROR", "Field problems are listed in error.issues[]. Fix the data; don't retry unchanged."], ["400", "INVALID_JSON", "Body isn't valid JSON."],
            ["401", "INVALID_CREDENTIALS", "Wrong, revoked or rotated key, or wrong X-MarginX-Integration."], ["401", "INVALID_SIGNATURE", "Signature mismatch or timestamp outside ±300 s. Check the server clock and sign the exact raw body."],
            ["403", "INTEGRATION_DISCONNECTED", "Website was disconnected in MarginX."], ["409", "IDEMPOTENCY_CONFLICT", "Idempotency-Key reused with a different body."],
            ["413", "PAYLOAD_TOO_LARGE", "256 KB per request (bulk: 5 MB, products: 1 MB)."], ["429", "RATE_LIMITED", "Wait for the Retry-After seconds."],
            ["5xx", "INTERNAL", "Retry with exponential backoff (1 s, 2 s, 4 s … max 5 tries) using the same Idempotency-Key."]].map(([h, c, d]) =>
            <tr key={c}><td>{h}</td><td><code>{c}</code></td><td>{d}</td></tr>)}
        </tbody></table></div>
        <p className="muted">Errors look like <code>{`{"error":{"code":"…","message":"…","requestId":"req_…","issues":[{"field":"…","message":"…"}]}}`}</code>. Quote the requestId when contacting support.</p>
      </section>
    </div>
  );
}

function Code({ text, lang }: { text: string; lang: string }) {
  const [c, setC] = useState(false);
  return <div className="ih-code"><span className="ih-code-lang">{lang}</span>
    <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(text); setC(true); setTimeout(() => setC(false), 1500); } catch { /* blocked */ } }} aria-label="Copy code">{c ? <Check size={14} /> : <Copy size={14} />}</button>
    <pre><code>{text}</code></pre></div>;
}

const ORDER_JSON = `{
  "external_order_id": "1045",
  "order_number": "#1045",
  "order_date": "2026-12-02T10:15:00Z",
  "status": "processing",
  "payment_method": "cod",
  "payment_status": "pending",
  "currency": "PKR",
  "subtotal": 4800, "discount": 300, "shipping": 250,
  "total": 4750,
  "customer": { "name": "Ayesha Khan", "phone": "+92 300 1234567", "city": "Lahore", "address": "House 12, Block C" },
  "courier": "SWX", "tracking": "SWX7341001",
  "items": [ { "sku": "ZL-BED-02", "name": "Cotton Bedsheet King", "quantity": 1, "unit_price": 4800 } ],
  "updated_at": "2026-12-02T10:15:00Z"
}`;

const NODE = (api: string) => `// marginx.js · server-side only. Node 18+ (built-in fetch, crypto).
import crypto from "node:crypto";

const BASE = process.env.MARGINX_API_BASE ?? "${api}";

export async function marginx(method, path, body, idempotencyKey) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = crypto.createHmac("sha256", process.env.MARGINX_API_SECRET).update(\`\${ts}.\${raw}\`).digest("hex");
  const res = await fetch(BASE + path, {
    method,
    headers: {
      "Content-Type": "application/json",
      Authorization: \`Bearer \${process.env.MARGINX_API_KEY}\`,
      "X-MarginX-Integration": process.env.MARGINX_INTEGRATION_ID,
      "X-MarginX-Timestamp": ts,
      "X-MarginX-Signature": \`v1=\${sig}\`,
      ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
    },
    body: method === "GET" ? undefined : raw,
  });
  const data = await res.json();
  if (!res.ok) throw Object.assign(new Error(data.error?.message), { status: res.status, data });
  return data;
}

// Express: push an order to MarginX whenever it is created or changes.
import express from "express";
const app = express();
app.use(express.json());

app.post("/checkout/complete", async (req, res) => {
  const order = await saveOrderInYourDb(req.body);           // your own logic
  await marginx("POST", "/orders", {
    external_order_id: String(order.id), order_date: order.createdAt, status: order.status,
    payment_method: order.paymentMethod, payment_status: order.paid ? "paid" : "pending",
    currency: "PKR", total: order.total, shipping: order.shipping, discount: order.discount,
    customer: { name: order.name, phone: order.phone, city: order.city, address: order.address },
    items: order.items.map(i => ({ sku: i.sku, name: i.name, quantity: i.qty, unit_price: i.price })),
    updated_at: order.updatedAt,
  }, \`order-\${order.id}-\${order.version}\`);                  // safe to retry
  res.json({ ok: true });
});

// One-off: confirm the credentials work.
// await marginx("POST", "/verify", {});`;

const REACT = `// React component: talks ONLY to your own backend.
export function PlaceOrderButton({ cart }) {
  async function placeOrder() {
    const res = await fetch("/checkout/complete", {        // your Express/Next/Laravel route
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(cart),
    });
    if (!res.ok) alert("Order failed, please try again.");
  }
  return <button onClick={placeOrder}>Place order</button>;
}
// ❌ Never: fetch("${"https://…"}/api/v1/integrations/orders", { headers: { Authorization: "Bearer mxk_live_…" } })
//    from the browser. The key and secret would be public.`;

const NEXT = (api: string) => `// app/api/checkout/route.ts · runs on the server
import crypto from "node:crypto";
import { NextResponse } from "next/server";

async function marginx(method: string, path: string, body?: unknown, idem?: string) {
  const raw = body === undefined ? "" : JSON.stringify(body);
  const ts = Math.floor(Date.now() / 1000).toString();
  const sig = crypto.createHmac("sha256", process.env.MARGINX_API_SECRET!).update(\`\${ts}.\${raw}\`).digest("hex");
  const res = await fetch((process.env.MARGINX_API_BASE ?? "${api}") + path, {
    method, cache: "no-store",
    headers: {
      "Content-Type": "application/json",
      Authorization: \`Bearer \${process.env.MARGINX_API_KEY}\`,
      "X-MarginX-Integration": process.env.MARGINX_INTEGRATION_ID!,
      "X-MarginX-Timestamp": ts, "X-MarginX-Signature": \`v1=\${sig}\`,
      ...(idem ? { "Idempotency-Key": idem } : {}),
    },
    body: method === "GET" ? undefined : raw,
  });
  return { status: res.status, data: await res.json() };
}

export async function POST(req: Request) {
  const order = await req.json();             // validate + save in your DB first
  const r = await marginx("POST", "/orders", {
    external_order_id: String(order.id), order_date: new Date().toISOString(),
    payment_method: "cod", payment_status: "pending", currency: "PKR", total: order.total,
    items: order.items, customer: order.customer,
  }, \`order-\${order.id}\`);
  return NextResponse.json({ ok: r.status < 300 }, { status: r.status < 300 ? 200 : 502 });
}`;

const PHP = (api: string) => `<?php
// MarginX client · PHP 8+, server-side. Laravel: put this in app/Services/MarginX.php
function marginx(string $method, string $path, ?array $body = null, ?string $idem = null): array {
    $raw = $body === null ? '' : json_encode($body, JSON_UNESCAPED_SLASHES);
    $ts  = (string) time();
    $sig = hash_hmac('sha256', $ts . '.' . $raw, getenv('MARGINX_API_SECRET'));
    $headers = [
        'Content-Type: application/json',
        'Authorization: Bearer ' . getenv('MARGINX_API_KEY'),
        'X-MarginX-Integration: ' . getenv('MARGINX_INTEGRATION_ID'),
        'X-MarginX-Timestamp: ' . $ts,
        'X-MarginX-Signature: v1=' . $sig,
    ];
    if ($idem) $headers[] = 'Idempotency-Key: ' . $idem;
    $ch = curl_init((getenv('MARGINX_API_BASE') ?: '${api}') . $path);
    curl_setopt_array($ch, [CURLOPT_CUSTOMREQUEST => $method, CURLOPT_HTTPHEADER => $headers,
        CURLOPT_RETURNTRANSFER => true, CURLOPT_TIMEOUT => 15]);
    if ($method !== 'GET') curl_setopt($ch, CURLOPT_POSTFIELDS, $raw);   // sign and send the SAME bytes
    $resp = curl_exec($ch); $status = curl_getinfo($ch, CURLINFO_HTTP_CODE); curl_close($ch);
    return ['status' => $status, 'data' => json_decode($resp, true)];
}

// Laravel: e.g. in an OrderObserver::saved() or a queued job
$r = marginx('POST', '/orders', [
    'external_order_id' => (string) $order->id,
    'order_date'        => $order->created_at->toIso8601String(),
    'status'            => $order->status,
    'payment_method'    => $order->payment_method,          // "cod"
    'payment_status'    => $order->is_paid ? 'paid' : 'pending',
    'currency'          => 'PKR',
    'total'             => (float) $order->total,
    'items'             => $order->items->map(fn($i) => ['sku' => $i->sku, 'name' => $i->name,
                              'quantity' => $i->qty, 'unit_price' => (float) $i->price])->all(),
    'updated_at'        => $order->updated_at->toIso8601String(),
], "order-{$order->id}-{$order->updated_at->timestamp}");`;

const VERIFY = `// Express endpoint that receives MarginX webhooks. Use the RAW body for the signature.
app.post("/marginx/webhooks", express.raw({ type: "application/json" }), (req, res) => {
  const ts = req.get("X-MarginX-Timestamp");
  const sig = (req.get("X-MarginX-Signature") || "").replace(/^v1=/, "");
  const expected = crypto.createHmac("sha256", process.env.MARGINX_API_SECRET).update(\`\${ts}.\${req.body}\`).digest("hex");
  const fresh = Math.abs(Date.now() / 1000 - Number(ts)) < 300;
  if (!fresh || sig.length !== 64 || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected)))
    return res.status(401).json({ ok: false });
  const event = JSON.parse(req.body);           // { id, type, created_at, integration_id, data }
  // de-duplicate on event.id, then handle event.type …
  res.json({ ok: true });
});`;
