// Some government servers (saskatchewan.ca) send their certificate without the intermediate certificate. Browsers fetch
// the missing one themselves ("AIA fetching"); Node doesn't, and fails with UNABLE_TO_VERIFY_LEAF_SIGNATURE.
// This downloads the missing intermediate named in the server's own certificate, checks that it really signed that
// certificate and that a trusted root signed it, and writes it to the file given (used as NODE_EXTRA_CA_CERTS).
//   node scripts/draws/aia.mjs extra-ca.pem www.saskatchewan.ca publications.saskatchewan.ca
import fs from "node:fs";
import tls from "node:tls";
import { X509Certificate } from "node:crypto";

const [out, ...hosts] = process.argv.slice(2);
const roots = tls.rootCertificates.map((p) => new X509Certificate(p));
const pems = new Set();
for (const host of hosts) {
  try {
    const leafDer = await new Promise((ok, no) => {
      const s = tls.connect({ host, port: 443, servername: host, rejectUnauthorized: false }, () => { const c = s.getPeerCertificate(false); s.end(); ok(c.raw); });
      s.on("error", no); s.setTimeout(20000, () => { s.destroy(); no(new Error("timeout")); });
    });
    const leaf = new X509Certificate(leafDer);
    const uri = ((leaf.infoAccess || "").match(/CA Issuers - URI:(\S+)/) || [])[1];
    if (!uri) { console.log(`${host}: no issuer address in its certificate`); continue; }
    const der = Buffer.from(await (await fetch(uri, { signal: AbortSignal.timeout(20000) })).arrayBuffer());
    const inter = new X509Certificate(der.toString("latin1").includes("BEGIN CERTIFICATE") ? der.toString() : der);
    if (!inter.ca || !leaf.verify(inter.publicKey)) { console.log(`${host}: downloaded certificate didn't sign the server's certificate; skipped`); continue; }
    if (!roots.some((r) => inter.checkIssued(r) && inter.verify(r.publicKey))) { console.log(`${host}: intermediate isn't signed by a trusted root; skipped`); continue; }
    pems.add(inter.toString());
    console.log(`${host}: added intermediate ${inter.subject.split("\n").find((l) => l.startsWith("CN=")) || ""}`);
  } catch (e) { console.log(`${host}: ${e.message}`); }
}
fs.writeFileSync(out, [...pems].join("\n"));
