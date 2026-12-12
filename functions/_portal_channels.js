// Shared identity for the four Canadian job boards: live chat source, Contact Us, and info@ mailboxes.
// workerpool.ca stays "workerpool". Portal hosts always win over a client-supplied source.
import { PORTALS, PORTAL_ORDER } from "../assets/job-check.js";

export const WORKERPOOL_INFO = "info@workerpool.ca";
export const BOARD_COLORS = {
  newcomer: "#D80621",
  youth: "#A50E22",
  aboriginal: "#9B1B30",
  jobsforall: "#C4162A",
};

export function boardList() {
  return PORTAL_ORDER.map((slug) => {
    const p = PORTALS[slug];
    return { slug, name: p.name, host: p.host, email: p.email, color: BOARD_COLORS[slug] || "#D80621" };
  });
}
export function boardBySlug(slug) {
  return boardList().find((b) => b.slug === slug) || null;
}
export function chatSourceName(slug) {
  if (!slug || slug === "workerpool") return "WorkerPool";
  return (boardBySlug(slug) || {}).name || "WorkerPool";
}
export function requestHost(request) {
  try { return new URL(request.url).hostname.replace(/^www\./i, "").toLowerCase().split(":")[0]; }
  catch { return ""; }
}
export function safePageUrl(raw, allowedHosts) {
  const allow = new Set((allowedHosts || []).map((h) => String(h || "").toLowerCase()));
  allow.add("workerpool.ca");
  try {
    const u = new URL(String(raw || ""));
    if (u.protocol !== "https:" && u.protocol !== "http:") return "";
    const h = u.hostname.replace(/^www\./i, "").toLowerCase();
    if (!allow.has(h) && !h.endsWith(".pages.dev")) return "";
    return (u.origin + u.pathname + u.search).slice(0, 500);
  } catch { return ""; }
}

// Which board a chat or voice note came from. A portal hostname cannot be relabelled as WorkerPool.
export function resolveChatSource(request, input = {}) {
  const host = requestHost(request);
  const boards = boardList();
  let board = boards.find((b) => b.host === host) || null;
  if (!board) {
    const asked = String(input.source || "").trim().toLowerCase();
    const candidate = boards.find((b) => b.slug === asked);
    if (candidate) {
      const url = String(input.sourceUrl || input.url || "");
      let path = String(input.page || "");
      let urlHost = "";
      try { const u = new URL(url); path += " " + u.pathname; urlHost = u.hostname.replace(/^www\./i, "").toLowerCase(); } catch { path += " " + url; }
      if (path.includes("/portals/" + candidate.slug) || urlHost === candidate.host || host === candidate.host) board = candidate;
    }
  }
  if (!board) {
    return {
      source: "workerpool",
      source_name: "WorkerPool",
      source_host: host || "workerpool.ca",
      source_url: safePageUrl(input.sourceUrl, ["workerpool.ca"]),
    };
  }
  return {
    source: board.slug,
    source_name: board.name,
    source_host: board.host,
    source_url: safePageUrl(input.sourceUrl, [board.host]) || `https://${board.host}/`,
  };
}

export function infoMailboxes() {
  return [
    { address: WORKERPOOL_INFO, name: "WorkerPool", signature: "WorkerPool Care Team\ninfo@workerpool.ca · workerpool.ca", color: "#0f766e" },
    ...boardList().map((b) => ({
      address: b.email,
      name: b.name,
      signature: `${b.name}\n${b.email} · ${b.host}`,
      color: b.color,
    })),
  ];
}
export function allowedMailDomains() {
  return ["workerpool.ca", ...boardList().map((b) => b.host)];
}
export function isAllowedMailbox(address) {
  const a = String(address || "").trim().toLowerCase();
  const at = a.lastIndexOf("@");
  if (at < 1) return false;
  if (!allowedMailDomains().includes(a.slice(at + 1))) return false;
  return /^[a-z0-9._+-]+$/.test(a.slice(0, at));
}

// Pick the mailbox that actually received the message. Known info@ addresses win over a catch-all guess.
export function mailboxForInbound(envelopeTo, parsed, addresses) {
  const known = new Set(infoMailboxes().map((a) => a.address));
  for (const a of addresses || []) known.add(String(a.address || "").toLowerCase());
  const bag = [envelopeTo, parsed && parsed.deliveredTo, ...((parsed && parsed.to) || []).map((x) => x.email), ...((parsed && parsed.cc) || []).map((x) => x.email)];
  for (const c of bag) {
    const email = addressOf(c);
    if (email && known.has(email)) return email;
  }
  return addressOf(envelopeTo) || addressOf(parsed && parsed.deliveredTo) || addressOf(parsed && parsed.to && parsed.to[0] && parsed.to[0].email) || "";
}
function addressOf(v) {
  const m = String(v || "").toLowerCase().match(/[a-z0-9._+-]+@[a-z0-9.-]+\.[a-z]{2,}/);
  return m ? m[0] : "";
}
