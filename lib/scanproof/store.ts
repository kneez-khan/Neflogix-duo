/**
 * ScanProof persistence.
 * In API_MODE=mock the API runs in the browser, so records and evidence files are stored in
 * IndexedDB: they survive page reloads, unlike the rest of the demo dataset.
 * The object stores mirror the production tables in supabase/migrations/*_scanproof.sql.
 * If IndexedDB is unavailable (e.g. some private windows), the store falls back to memory and
 * reports `persistent: false` so the UI can warn the user.
 */

export const TABLES = [
  "parcels", "parcel_qr_codes", "parcel_scans", "parcel_proofs", "proof_attachments", "evidence_files",
  "parcel_timeline", "parcel_verifications", "parcel_disputes", "scan_device_logs", "evidence_history", "meta",
] as const;
export type Table = typeof TABLES[number];

const DB_NAME = "marginx_scanproof";
const DB_VERSION = 1;

type Row = { id: string; [k: string]: unknown };

class Store {
  private db: IDBDatabase | null = null;
  private mem = new Map<Table, Map<string, Row>>();
  private ready: Promise<void> | null = null;
  persistent = false;

  init() {
    if (!this.ready) this.ready = this.open();
    return this.ready;
  }

  private async open() {
    for (const t of TABLES) this.mem.set(t, new Map());
    if (typeof indexedDB === "undefined") return;
    try {
      this.db = await new Promise<IDBDatabase>((res, rej) => {
        const req = indexedDB.open(DB_NAME, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          for (const t of TABLES) if (!db.objectStoreNames.contains(t)) db.createObjectStore(t, { keyPath: "id" });
        };
        req.onsuccess = () => res(req.result);
        req.onerror = () => rej(req.error);
        req.onblocked = () => rej(new Error("IndexedDB blocked"));
      });
      // Load metadata tables into memory; evidence_files (binary) stay on disk and are read on demand.
      for (const t of TABLES) {
        if (t === "evidence_files") continue;
        const rows = await this.tx<Row[]>(t, "readonly", s => s.getAll());
        const m = this.mem.get(t)!; for (const r of rows) m.set(r.id, r);
      }
      this.persistent = true;
    } catch {
      this.db = null; this.persistent = false;
    }
  }

  private tx<T>(table: Table, mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
    return new Promise((res, rej) => {
      const t = this.db!.transaction(table, mode); const r = fn(t.objectStore(table));
      r.onsuccess = () => res(r.result as T); r.onerror = () => rej(r.error);
    });
  }

  all<T>(table: Table): T[] { return [...this.mem.get(table)!.values()] as unknown as T[]; }
  get<T>(table: Table, id: string): T | undefined { return this.mem.get(table)!.get(id) as unknown as T | undefined; }
  find<T>(table: Table, pred: (r: T) => boolean): T | undefined { for (const r of this.mem.get(table)!.values()) if (pred(r as unknown as T)) return r as unknown as T; return undefined; }
  filter<T>(table: Table, pred: (r: T) => boolean): T[] { return this.all<T>(table).filter(pred); }

  async put<T extends { id: string }>(table: Table, row: T): Promise<T> {
    if (table !== "evidence_files") this.mem.get(table)!.set(row.id, row as unknown as Row);
    else if (!this.db) this.mem.get(table)!.set(row.id, row as unknown as Row);
    if (this.db) await this.tx(table, "readwrite", s => s.put(row));
    return row;
  }
  /** Binary evidence is read lazily from disk. */
  async getFile(id: string): Promise<{ id: string; blob: Blob } | undefined> {
    if (!this.db) return this.mem.get("evidence_files")!.get(id) as unknown as { id: string; blob: Blob } | undefined;
    return this.tx("evidence_files", "readonly", s => s.get(id));
  }
}

export const store = new Store();

// ---------------- crypto helpers ----------------
const enc = new TextEncoder();
export const b64url = (buf: ArrayBuffer | Uint8Array) => {
  const bytes = buf instanceof Uint8Array ? buf : new Uint8Array(buf); let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
};
const fromB64url = (s: string) => { const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)); return Uint8Array.from(b, c => c.charCodeAt(0)); };

export const randomId = (prefix: string, bytes = 9) => `${prefix}_${b64url(crypto.getRandomValues(new Uint8Array(bytes)))}`;
/** 128-bit opaque random token. Carries no order, customer or financial data. */
export const newToken = () => b64url(crypto.getRandomValues(new Uint8Array(16)));
export async function sha256Hex(data: string | ArrayBuffer | Uint8Array) {
  const bytes = typeof data === "string" ? enc.encode(data) : data instanceof Uint8Array ? data : new Uint8Array(data);
  const d = await crypto.subtle.digest("SHA-256", bytes as BufferSource);
  return [...new Uint8Array(d)].map(b => b.toString(16).padStart(2, "0")).join("");
}

interface Keys { id: "keys"; aes: CryptoKey; hmac: CryptoKey }
let keys: Keys | null = null;
/** Non-extractable keys, generated once per installation and kept in IndexedDB (never exported). */
async function getKeys(): Promise<Keys> {
  if (keys) return keys;
  const existing = store.get<Keys>("meta", "keys");
  if (existing?.aes && existing?.hmac) return (keys = existing);
  const aes = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
  const hmac = await crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, ["sign", "verify"]);
  keys = { id: "keys", aes, hmac };
  await store.put("meta", keys);
  return keys;
}
/** Encrypts a QR token at rest so it can be re-printed; lookups use the SHA-256 hash only. */
export async function sealToken(token: string) {
  const { aes } = await getKeys(); const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, aes, enc.encode(token));
  return `${b64url(iv)}.${b64url(ct)}`;
}
export async function openToken(sealed: string) {
  const { aes } = await getKeys(); const [iv, ct] = sealed.split(".");
  const pt = await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromB64url(iv) }, aes, fromB64url(ct));
  return new TextDecoder().decode(pt);
}
/** Signed, expiring evidence links: sig = HMAC(fileId|userId|exp). */
export async function signLink(fileId: string, userId: string, exp: number) {
  const { hmac } = await getKeys();
  return b64url(await crypto.subtle.sign("HMAC", hmac, enc.encode(`${fileId}|${userId}|${exp}`)));
}
export async function verifyLink(fileId: string, userId: string, exp: number, sig: string) {
  if (!sig || !(exp > Date.now())) return false;
  const { hmac } = await getKeys();
  try { return await crypto.subtle.verify("HMAC", hmac, fromB64url(sig), enc.encode(`${fileId}|${userId}|${exp}`)); } catch { return false; }
}

/** Reads the leading bytes of an image to confirm its real type (never trust the declared MIME). */
export function sniffImage(bytes: Uint8Array): "image/jpeg" | "image/png" | "image/webp" | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  if (bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 && bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50) return "image/webp";
  return null;
}
export function dataUrlToBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  const m = /^data:([a-z/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  try { const bin = atob(m[2]); return { mime: m[1], bytes: Uint8Array.from(bin, c => c.charCodeAt(0)) }; } catch { return null; }
}
export async function blobToDataUrl(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer()); let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:${blob.type};base64,${btoa(bin)}`;
}
