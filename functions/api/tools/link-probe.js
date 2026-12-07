// TEMPORARY diagnostic for Link summary (delete after use): tries to open ONE fixed canada.ca page from Cloudflare
// in a few ways and reports status, size and timing only. No page content is returned, no input is accepted.
const URL0 = "https://www.canada.ca/en/immigration-refugees-citizenship/services/work-canada/special-instructions/francophone-mobility.html";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 WorkerPoolLinkSummary/1.0";
async function one(name, init) {
  const t0 = Date.now();
  try {
    const r = await Promise.race([fetch(URL0, init), new Promise((_, no) => setTimeout(() => no(new Error("timeout 15s")), 15000))]);
    const b = await r.arrayBuffer();
    return { name, status: r.status, ms: Date.now() - t0, bytes: b.byteLength, type: r.headers.get("content-type"), server: r.headers.get("server"), location: r.headers.get("location") };
  } catch (e) { return { name, error: String(e && e.message || e), ms: Date.now() - t0 }; }
}
export async function onRequestGet() {
  const out = [];
  out.push(await one("plain", {}));
  out.push(await one("browser headers", { headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,*/*;q=0.5", "accept-language": "en-CA,en;q=0.9" } }));
  out.push(await one("as link-summary (manual redirect + cache)", { redirect: "manual", headers: { "user-agent": UA, accept: "text/html,application/xhtml+xml,application/pdf;q=0.9,*/*;q=0.5", "accept-language": "en-CA,en;q=0.9" }, cf: { cacheTtl: 300 } }));
  return new Response(JSON.stringify({ at: new Date().toISOString(), results: out }, null, 1), { headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
