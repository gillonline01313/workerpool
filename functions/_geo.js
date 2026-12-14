/* Where a job is: city + province -> latitude and longitude, for the map in the job-ad PDF.
   Looked up once per place with OpenStreetMap's Nominatim (its usage policy: an identifying User-Agent, at most one request a second,
   results cached, attribution shown), then kept in D1 table jn_geo for good, a miss included, so each place is asked about once. */
const UA = "WorkerPool job boards/1.0 (+https://workerpool.ca; info@workerpool.ca)";
let ready = false;
async function ensure(env) {
  if (ready) return;
  await env.DB.prepare(`CREATE TABLE IF NOT EXISTS jn_geo (place TEXT PRIMARY KEY, lat REAL, lng REAL, found INTEGER NOT NULL, at TEXT NOT NULL)`).run();
  ready = true;
}
const PROV = { AB: "Alberta", BC: "British Columbia", MB: "Manitoba", NB: "New Brunswick", NL: "Newfoundland and Labrador", NS: "Nova Scotia",
  NT: "Northwest Territories", NU: "Nunavut", ON: "Ontario", PE: "Prince Edward Island", QC: "Quebec", SK: "Saskatchewan", YT: "Yukon" };
const keyOf = (city, province) => `${String(city || "").trim().toLowerCase()}|${String(province || "").trim().toUpperCase()}`;

export async function geocodePlace(env, city, province, { fetchImpl = fetch } = {}) {
  if (!env?.DB || !String(city || "").trim()) return null;
  await ensure(env);
  const key = keyOf(city, province);
  const hit = await env.DB.prepare(`SELECT lat, lng, found, at FROM jn_geo WHERE place=?`).bind(key).first();
  // A miss is tried again after 30 days (a new town, or Nominatim was down).
  if (hit && (hit.found || Date.now() - Date.parse(hit.at) < 30 * 864e5)) return hit.found ? { lat: hit.lat, lng: hit.lng } : null;
  const q = new URLSearchParams({ city: String(city).trim(), state: PROV[String(province || "").trim().toUpperCase()] || String(province || "").trim(), country: "Canada", format: "jsonv2", limit: "1", countrycodes: "ca" });
  let found = null;
  try {
    const r = await fetchImpl(`https://nominatim.openstreetmap.org/search?${q}`, { headers: { "user-agent": UA, referer: "https://workerpool.ca/" }, signal: AbortSignal.timeout(4000) });
    if (r.ok) {
      const j = await r.json();
      const lat = Number(j?.[0]?.lat), lng = Number(j?.[0]?.lon);
      // Inside Canada's box, or it's a wrong match.
      if (lat > 41 && lat < 84 && lng > -142 && lng < -52) found = { lat, lng };
    } else if (r.status >= 500 || r.status === 429) return null; // not cached: try again next time
  } catch { return null; }
  await env.DB.prepare(`INSERT OR REPLACE INTO jn_geo (place, lat, lng, found, at) VALUES (?,?,?,?,?)`)
    .bind(key, found?.lat ?? null, found?.lng ?? null, found ? 1 : 0, new Date().toISOString()).run();
  return found;
}
