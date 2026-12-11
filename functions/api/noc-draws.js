// NOC Scanner, live draws: before answering, re-read the official draw pages that matter for this scan, then return
// every draw from the last 2 years plus each source's status. A source read in the last 30 minutes isn't read again.
// GET /api/noc-draws?prov=BC&er=ER5940
//   no prov → re-read Express Entry (IRCC);  prov → Express Entry + that province's PNP + its RCIP/FCIP communities
//   (er narrows the communities to that economic region). At most 6 pages per scan (Cloudflare's per-request limit).
import { refreshDraws, AUTO_SOURCE_IDS, BATCH } from "../_drawstore.js";
import { autoDraws, edits, merge } from "../_draws.js";
import { nocAccess, payRequired } from "../_nocpass.js";

const FRESH_MS = 30 * 60e3;
// RCIP/FCIP source id → economic region (same as tools/noc-scanner/programs.js)
const COMMUNITY_ER = { "rcip-pictou": "ER1220", "fcip-acadian": "ER1310", "rcip-northbay": "ER3590", "rcip-sudbury": "ER3590", "rcip-timmins": "ER3590", "rcip-ssm": "ER3590",
  "rcip-thunderbay": "ER3595", "fcip-superioreast": "ER3590", "rcip-steinbach": "ER4610", "rcip-altona": "ER4620", "rcip-brandon": "ER4630", "fcip-stpierre": "ER4610",
  "rcip-moosejaw": "ER4720", "rcip-claresholm": "ER4810", "rcip-westkootenay": "ER5940", "rcip-nos": "ER5930", "rcip-peaceliard": "ER5980", "fcip-kelowna": "ER5930" };

export async function onRequestGet({ request, env }) {
  const u = new URL(request.url);
  { const n = new URL(request.url).searchParams.get("noc") || ""; if (!/^\d{5}$/.test(n) || !(await nocAccess(env, request, n))) return payRequired(); }
  const prov = (u.searchParams.get("prov") || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 2);
  const er = (u.searchParams.get("er") || "").toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 8);
  let auto = await autoDraws(request, env);
  const srcs = new Map((auto.sources || []).map((s) => [s.id, s]));
  // which sources this scan depends on
  let want = ["ee"];
  if (prov) {
    const pnp = (auto.sources || []).filter((s) => s.jur === prov).map((s) => s.id);
    const com = (auto.sources || []).filter((s) => s.jur === "RCIP" && s.prov === prov && (!er || er.length <= 4 || COMMUNITY_ER[s.id] === er)).map((s) => s.id);
    want.push(...pnp, ...com);
  }
  want = [...new Set(want)].filter((id) => AUTO_SOURCE_IDS.includes(id));
  const stale = want.filter((id) => { const s = srcs.get(id); return !s || !s.checked || Date.now() - Date.parse(s.checked) > FRESH_MS; }).slice(0, BATCH);
  let reread = [], error = null;
  if (stale.length) {
    try {
      const r = await Promise.race([refreshDraws(env, request, stale), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 25000))]);
      reread = (r.sources || []).map((s) => ({ id: s.id, ok: s.ok, error: s.ok ? null : s.error || null }));
      auto = await autoDraws(request, env);
    } catch (e) { error = "Some official pages didn't answer in time; showing their last reading."; }
  }
  const since = new Date(Date.now() - 745 * 864e5).toISOString().slice(0, 10);
  const draws = merge(auto, await edits(env), false).filter((d) => d.date >= since)
    .map(({ jur, prov, program, date, stream, invites, score, scoreLabel, note, source }) => ({ jur, prov: prov || null, program, date, stream, invites, score, scoreLabel, note, source }));
  const sources = (auto.sources || []).map(({ id, jur, prov, program, name, url, ok, checked, lastOk, status, statusChecked, changed, waiting }) =>
    ({ id, jur, prov: prov || null, program, name, url, ok: !!ok, checked: checked || null, lastOk: lastOk || null, status: status || null, statusChecked: statusChecked || null, changed: changed || null, waiting: waiting || null }));
  return new Response(JSON.stringify({ ok: true, now: new Date().toISOString(), wanted: want, reread, fresh: want.filter((id) => !stale.includes(id)), error, draws, sources }), {
    headers: { "content-type": "application/json", "cache-control": "no-store" } });
}
