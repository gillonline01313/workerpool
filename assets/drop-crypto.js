/* Secure drop: the encryption, shared by the admin tab (admin/secure-drop.js) and the page that opens a drop (drop/index.html).
   Everything here runs in the browser. The link is /drop/#ID.SECRET: browsers never send the part after "#" to a server,
   so WorkerPool and Cloudflare never receive SECRET (or the passcode) and can't read what was sent.
   SECRET (32 random bytes), with the passcode mixed in when there is one, makes two separate keys:
     enc   AES-256-GCM key for the contents
     auth  proof that the visitor has the whole link and the right passcode. The server keeps only its SHA-256 and
           hands the contents over once, to the first visitor who sends it. */
const te = new TextEncoder(), td = new TextDecoder();
export const MAX_BYTES = 25 * 1024 * 1024;
const LABEL = "workerpool-drop-1";
export const b64u = (buf) => { let s = ""; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
export const unb64u = (s) => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
export const newSecret = () => b64u(crypto.getRandomValues(new Uint8Array(32)));
export async function sha256hex(s) { return [...new Uint8Array(await crypto.subtle.digest("SHA-256", te.encode(s)))].map((b) => b.toString(16).padStart(2, "0")).join(""); }

export async function keysFor(secret, passcode) {
  let ikm = unb64u(secret);
  if (ikm.length !== 32) throw new Error("This link isn't complete. Check you copied all of it.");
  const salt = ikm;
  if (passcode) {
    const p = await crypto.subtle.importKey("raw", te.encode(String(passcode).trim().normalize("NFKC")), "PBKDF2", false, ["deriveBits"]);
    ikm = new Uint8Array(await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 600000 }, p, 256));
  }
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveKey", "deriveBits"]);
  const h = (info) => ({ name: "HKDF", hash: "SHA-256", salt, info: te.encode(LABEL + "/" + info) });
  return {
    enc: await crypto.subtle.deriveKey(h("enc"), k, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]),
    auth: b64u(await crypto.subtle.deriveBits(h("auth"), k, 256)),
  };
}
/* Contents: 4-byte length, JSON { from, message, files: [{ name, size }] }, then the files one after another; all encrypted
   together, so file names are hidden too. Result: 12-byte IV + ciphertext. */
export async function seal(key, { from = "", message = "", files = [] }) {
  const parts = []; for (const f of files) parts.push({ name: f.name, data: new Uint8Array(await f.arrayBuffer()) });
  const head = te.encode(JSON.stringify({ from, message, files: parts.map((p) => ({ name: p.name, size: p.data.length })) }));
  const out = new Uint8Array(4 + head.length + parts.reduce((n, p) => n + p.data.length, 0));
  new DataView(out.buffer).setUint32(0, head.length); out.set(head, 4);
  let at = 4 + head.length; for (const p of parts) { out.set(p.data, at); at += p.data.length; }
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: te.encode(LABEL) }, key, out));
  const box = new Uint8Array(12 + ct.length); box.set(iv); box.set(ct, 12); return box;
}
export async function unseal(key, buf) {
  const box = new Uint8Array(buf);
  const out = new Uint8Array(await crypto.subtle.decrypt({ name: "AES-GCM", iv: box.subarray(0, 12), additionalData: te.encode(LABEL) }, key, box.subarray(12)));
  const n = new DataView(out.buffer).getUint32(0), head = JSON.parse(td.decode(out.subarray(4, 4 + n)));
  let at = 4 + n;
  return { from: head.from || "", message: head.message || "", files: (head.files || []).map((f) => { const data = out.slice(at, at + f.size); at += f.size; return { name: f.name, data }; }) };
}
