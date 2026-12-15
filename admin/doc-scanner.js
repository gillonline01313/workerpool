/* Admin → Doc scanner. Turns phone photos and badly scanned PDFs of documents into clean scanned pages and one PDF,
   like the document scanner in Google Drive / Files. Everything runs in this browser tab: nothing is uploaded, saved or
   logged, and the pages are gone when you lock the console or reload.

   For each photo (or each page of an uploaded PDF):
   1. Find the document: two detectors run on a small copy of the picture and the better quadrilateral wins.
      - Region: paper is light and not very colourful, so a brightness-minus-colour score is split with Otsu's threshold,
        holes are filled and the biggest region is taken.
      - Edges: Sobel edges are thickened, everything reachable from the picture's border without crossing an edge is
        background, and the biggest closed region is the page (works on light tables, where the region test fails).
      Each region's convex hull gives the largest four-corner shape inside it; candidates are scored by how strong the
      edges are along their sides. If nothing convincing is found, the corners start at the picture's edges.
   2. The corners can be dragged (mouse or finger). "Auto" finds them again, "Whole picture" resets them.
   3. The page is straightened with a perspective transform (homography, bilinear sampling) to a flat rectangle whose
      proportions come from the corner distances, then rotated if asked.
   4. Look: Original, Colour scan (uneven lighting and shadows removed, paper made white, colours kept),
      Greyscale (same, in grey) or Black & white (crisp text on white). Lighting is estimated from a blurred
      max-filtered copy of the page, so shadows and gradients disappear.
   5. Save as one PDF (fitted to each page, Letter or A4) with pdf-lib, or each page as a JPG.

   Libraries: pdf.js (assets/vendor/pdfjs) to read PDFs, pdf-lib (assets/vendor/pdf-lib) to write them. */
(function () {
"use strict";
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
const pdflib = () => (window.__wpPdfLib ||= import("/assets/vendor/pdf-lib/pdf-lib.esm.min.js"));
const pdfjs = () => window.__wpPdfjs || (window.__wpPdfjs = import("/assets/vendor/pdfjs/pdf.min.js").then((m) => { m.GlobalWorkerOptions.workerSrc = "/assets/vendor/pdfjs/pdf.worker.min.js"; return m; }));
const tick = () => new Promise((r) => setTimeout(r, 0));
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);

/* ---------------- image helpers (plain arrays, so they also run in tests) ---------------- */
function canvas(w, h) { const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function ctx2d(c) { return c.getContext("2d", { willReadFrequently: true }); }
// Small copy of a picture for detection: luminance, saturation and the scale used
function smallCopy(src, maxSide = 420) {
  const sw = src.width, sh = src.height, k = Math.min(1, maxSide / Math.max(sw, sh));
  const c = canvas(sw * k, sh * k), x = ctx2d(c);
  x.imageSmoothingQuality = "high"; x.drawImage(src, 0, 0, c.width, c.height);
  const d = x.getImageData(0, 0, c.width, c.height).data, n = c.width * c.height;
  const lum = new Float32Array(n), sat = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const r = d[p], g = d[p + 1], b = d[p + 2], mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    lum[i] = 0.299 * r + 0.587 * g + 0.114 * b; sat[i] = mx - mn;
  }
  return { w: c.width, h: c.height, lum, sat, k: c.width / sw };
}
function boxBlur(a, w, h, r) { // separable box blur, run twice ≈ Gaussian
  const t = new Float32Array(a.length), o = new Float32Array(a.length);
  for (let pass = 0; pass < 2; pass++) {
    const src = pass ? o : a;
    for (let y = 0; y < h; y++) { let s = 0; const row = y * w;
      for (let x = -r; x <= r; x++) s += src[row + clamp(x, 0, w - 1)];
      for (let x = 0; x < w; x++) { t[row + x] = s / (2 * r + 1); s += src[row + clamp(x + r + 1, 0, w - 1)] - src[row + clamp(x - r, 0, w - 1)]; } }
    for (let x = 0; x < w; x++) { let s = 0;
      for (let y = -r; y <= r; y++) s += t[clamp(y, 0, h - 1) * w + x];
      for (let y = 0; y < h; y++) { o[y * w + x] = s / (2 * r + 1); s += t[clamp(y + r + 1, 0, h - 1) * w + x] - t[clamp(y - r, 0, h - 1) * w + x]; } }
  }
  return o;
}
function otsu(a, lo = 0, hi = 255) {
  const bins = 256, hist = new Float64Array(bins), span = hi - lo || 1;
  for (let i = 0; i < a.length; i++) hist[clamp(Math.floor(((a[i] - lo) / span) * 255), 0, 255)]++;
  let sum = 0, sumB = 0, wB = 0, best = 0, th = 127; const tot = a.length;
  for (let i = 0; i < bins; i++) sum += i * hist[i];
  for (let i = 0; i < bins; i++) { wB += hist[i]; if (!wB) continue; const wF = tot - wB; if (!wF) break;
    sumB += i * hist[i]; const mB = sumB / wB, mF = (sum - sumB) / wF, v = wB * wF * (mB - mF) * (mB - mF);
    if (v > best) { best = v; th = i; } }
  return lo + ((th + 0.5) / 255) * span;
}
function morph(m, w, h, r, dilate) { // square max/min filter on a 0/1 mask, separable
  const t = new Uint8Array(m.length), o = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = dilate ? 0 : 1;
    for (let d = -r; d <= r; d++) { const xx = x + d; if (xx < 0 || xx >= w) continue; const q = m[y * w + xx]; if (dilate ? q : !q) { v = dilate ? 1 : 0; break; } }
    t[y * w + x] = v; }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let v = dilate ? 0 : 1;
    for (let d = -r; d <= r; d++) { const yy = y + d; if (yy < 0 || yy >= h) continue; const q = t[yy * w + x]; if (dilate ? q : !q) { v = dilate ? 1 : 0; break; } }
    o[y * w + x] = v; }
  return o;
}
// Pixels of the mask not reachable from the border through 0-pixels are "enclosed": fills holes / finds closed shapes.
function outsideFrom(mask, w, h) { // 1 = reachable from the border through mask==0
  const out = new Uint8Array(w * h), st = new Int32Array(w * h); let n = 0;
  const push = (i) => { if (!out[i] && !mask[i]) { out[i] = 1; st[n++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  while (n) { const i = st[--n], x = i % w; if (x > 0) push(i - 1); if (x < w - 1) push(i + 1); if (i >= w) push(i - w); if (i < w * (h - 1)) push(i + w); }
  return out;
}
function biggestComponent(mask, w, h) {
  const lab = new Int32Array(w * h), st = new Int32Array(w * h); let best = 0, bestId = 0, id = 0;
  for (let s = 0; s < w * h; s++) { if (!mask[s] || lab[s]) continue; id++; let n = 0, size = 0; lab[s] = id; st[n++] = s;
    while (n) { const i = st[--n]; size++; const x = i % w;
      if (x > 0 && mask[i - 1] && !lab[i - 1]) { lab[i - 1] = id; st[n++] = i - 1; }
      if (x < w - 1 && mask[i + 1] && !lab[i + 1]) { lab[i + 1] = id; st[n++] = i + 1; }
      if (i >= w && mask[i - w] && !lab[i - w]) { lab[i - w] = id; st[n++] = i - w; }
      if (i < w * (h - 1) && mask[i + w] && !lab[i + w]) { lab[i + w] = id; st[n++] = i + w; } }
    if (size > best) { best = size; bestId = id; } }
  const o = new Uint8Array(w * h); if (!bestId) return { mask: o, size: 0 };
  for (let i = 0; i < w * h; i++) o[i] = lab[i] === bestId ? 1 : 0;
  return { mask: o, size: best };
}
function hull(pts) { // Andrew's monotone chain, counter-clockwise in image coordinates
  pts = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo = [], up = [];
  for (const p of pts) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = pts.length - 1; i >= 0; i--) { const p = pts[i]; while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], p) <= 0) up.pop(); up.push(p); }
  up.pop(); lo.pop(); return lo.concat(up);
}
const triArea = (a, b, c) => Math.abs((b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])) / 2;
function polyArea(p) { let s = 0; for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
// Largest quadrilateral with corners on the hull: for every diagonal, the best corner on each side
function maxQuad(H) {
  if (H.length < 4) return null;
  if (H.length > 90) { const step = H.length / 90, s = []; for (let i = 0; i < 90; i++) s.push(H[Math.floor(i * step)]); H = s; }
  const n = H.length; let best = 0, q = null;
  for (let i = 0; i < n; i++) for (let j = i + 2; j < n; j++) {
    let b1 = 0, k1 = -1; for (let k = i + 1; k < j; k++) { const a = triArea(H[i], H[k], H[j]); if (a > b1) { b1 = a; k1 = k; } }
    let b2 = 0, k2 = -1; for (let k = j + 1; k < n + i; k++) { const a = triArea(H[i], H[k % n], H[j]); if (a > b2) { b2 = a; k2 = k % n; } }
    if (k1 >= 0 && k2 >= 0 && b1 + b2 > best) { best = b1 + b2; q = [H[i], H[k1], H[j], H[k2]]; }
  }
  return q;
}
// Corners in order: top-left, top-right, bottom-right, bottom-left
function orderCorners(q) {
  const c = q.reduce((s, p) => [s[0] + p[0] / 4, s[1] + p[1] / 4], [0, 0]);
  const s = q.slice().sort((a, b) => Math.atan2(a[1] - c[1], a[0] - c[0]) - Math.atan2(b[1] - c[1], b[0] - c[0]));
  // after sorting by angle from -π: starts near the left going clockwise in screen space (top-left region first)
  let tl = 0; for (let i = 1; i < 4; i++) if (s[i][0] + s[i][1] < s[tl][0] + s[tl][1]) tl = i;
  return [0, 1, 2, 3].map((i) => s[(tl + i) % 4]);
}
function edgeSupport(q, mag, w, h) { // mean gradient along the four sides
  let s = 0, n = 0;
  for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], L = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let t = 0; t <= L; t += 1) { const x = Math.round(a[0] + ((b[0] - a[0]) * t) / L), y = Math.round(a[1] + ((b[1] - a[1]) * t) / L);
      let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = x + dx, yy = y + dy; if (xx >= 0 && yy >= 0 && xx < w && yy < h) m = Math.max(m, mag[yy * w + xx]); }
      s += m; n++; } }
  return n ? s / n : 0;
}
function quadFromMask(mask, w, h) {
  const pts = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const i = y * w + x; if (!mask[i]) continue;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || !mask[i - 1] || !mask[i + 1] || !mask[i - w] || !mask[i + w]) pts.push([x, y]); }
  if (pts.length < 8) return null;
  const q = maxQuad(hull(pts)); return q ? orderCorners(q) : null;
}
// Finds the document's four corners in a picture (canvas, image or bitmap). Returns { quad, found, score } in the
// picture's own pixels; quad is the whole picture when nothing convincing is found.
function detect(src) {
  const S = smallCopy(src), { w, h } = S, N = w * h;
  const L = boxBlur(S.lum, w, h, 2), Sat = boxBlur(S.sat, w, h, 2);
  // gradient magnitude
  const mag = new Float32Array(N);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) { const i = y * w + x;
    const gx = -L[i - w - 1] - 2 * L[i - 1] - L[i + w - 1] + L[i - w + 1] + 2 * L[i + 1] + L[i + w + 1];
    const gy = -L[i - w - 1] - 2 * L[i - w] - L[i - w + 1] + L[i + w - 1] + 2 * L[i + w] + L[i + w + 1];
    mag[i] = Math.hypot(gx, gy); }
  const cands = [];
  // 1. Region: light, low-colour pixels
  const score = new Float32Array(N); for (let i = 0; i < N; i++) score[i] = L[i] - 0.6 * Sat[i];
  const th = otsu(score, -153, 255);
  let m = new Uint8Array(N); for (let i = 0; i < N; i++) m[i] = score[i] > th ? 1 : 0;
  m = morph(morph(m, w, h, 2, false), w, h, 2, true); // open: drop specks
  m = morph(morph(m, w, h, 3, true), w, h, 3, false); // close: join text gaps
  const outside = outsideFrom(m, w, h); for (let i = 0; i < N; i++) m[i] = outside[i] ? 0 : 1; // fill holes
  const big = biggestComponent(m, w, h);
  if (big.size > N * 0.08) { const q = quadFromMask(big.mask, w, h); if (q) cands.push(q); }
  // 2. Edges: closed outline
  const mt = otsu(mag, 0, Math.max(1, Math.max(...sampleMax(mag))));
  let e = new Uint8Array(N); for (let i = 0; i < N; i++) e[i] = mag[i] > mt ? 1 : 0;
  e = morph(e, w, h, 2, true);
  const out2 = outsideFrom(e, w, h); const inside = new Uint8Array(N); for (let i = 0; i < N; i++) inside[i] = out2[i] ? 0 : 1;
  const big2 = biggestComponent(inside, w, h);
  if (big2.size > N * 0.08 && big2.size < N * 0.995) { const q = quadFromMask(big2.mask, w, h); if (q) cands.push(q); }
  // pick: strong edges along the sides, reasonable size, convex
  let best = null, bestS = 0;
  const meanMag = mag.reduce((a, b) => a + b, 0) / N || 1;
  for (const q of cands) {
    const area = polyArea(q) / N; if (area < 0.1 || !convex(q)) continue;
    const s = (edgeSupport(q, mag, w, h) / meanMag) * Math.sqrt(area);
    if (s > bestS) { bestS = s; best = q; }
  }
  const full = [[0, 0], [src.width, 0], [src.width, src.height], [0, src.height]];
  if (!best || bestS < 1.2) return { quad: full, found: false, score: bestS };
  // pulled in slightly (0.6%) so no sliver of the table shows along the edges
  const cx = best.reduce((t, p) => t + p[0] / 4, 0), cy = best.reduce((t, p) => t + p[1] / 4, 0);
  return { quad: best.map(([x, y]) => [clamp((x + 0.5 + (cx - x) * 0.012) / S.k, 0, src.width), clamp((y + 0.5 + (cy - y) * 0.012) / S.k, 0, src.height)]), found: true, score: bestS };
}
function sampleMax(a) { const step = Math.max(1, Math.floor(a.length / 5000)), o = []; for (let i = 0; i < a.length; i += step) o.push(a[i]); o.sort((x, y) => x - y); return [o[Math.floor(o.length * 0.995)] || 1]; }
function convex(q) { let sign = 0; for (let i = 0; i < 4; i++) { const a = q[i], b = q[(i + 1) % 4], c = q[(i + 2) % 4];
  const z = (b[0] - a[0]) * (c[1] - b[1]) - (b[1] - a[1]) * (c[0] - b[0]); if (Math.abs(z) < 1e-9) return false; const s = Math.sign(z); if (sign && s !== sign) return false; sign = s; } return true; }

/* ---------------- straighten ---------------- */
// 3x3 homography taking the unit square corners (0,0),(1,0),(1,1),(0,1) to q
function squareToQuad(q) {
  const [[x0, y0], [x1, y1], [x2, y2], [x3, y3]] = q;
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2, sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3;
  let g = 0, hh = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) { const den = dx1 * dy2 - dx2 * dy1; g = (sx * dy2 - dx2 * sy) / den; hh = (dx1 * sy - sx * dy1) / den; }
  return [x1 - x0 + g * x1, x3 - x0 + hh * x3, x0, y1 - y0 + g * y1, y3 - y0 + hh * y3, y0, g, hh, 1];
}
// Output size from the corner distances (longest side capped), so the page keeps its real proportions
function outSize(q, maxSide = 2400) {
  const d = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
  let W = Math.max(d(q[0], q[1]), d(q[3], q[2])), H = Math.max(d(q[0], q[3]), d(q[1], q[2]));
  const k = Math.min(1, maxSide / Math.max(W, H)); return [Math.max(8, Math.round(W * k)), Math.max(8, Math.round(H * k))];
}
function warp(src, q, maxSide = 2400) {
  const [W, H] = outSize(q, maxSide);
  const sc = canvas(src.width, src.height), sx = ctx2d(sc); sx.drawImage(src, 0, 0);
  const s = sx.getImageData(0, 0, sc.width, sc.height), sd = s.data, sw = sc.width, shh = sc.height;
  const oc = canvas(W, H), ox = ctx2d(oc), o = ox.createImageData(W, H), od = o.data;
  const M = squareToQuad(q);
  for (let y = 0; y < H; y++) { const v = (y + 0.5) / H;
    for (let x = 0; x < W; x++) { const u = (x + 0.5) / W, z = M[6] * u + M[7] * v + 1;
      let px = (M[0] * u + M[1] * v + M[2]) / z - 0.5, py = (M[3] * u + M[4] * v + M[5]) / z - 0.5;
      px = clamp(px, 0, sw - 1.001); py = clamp(py, 0, shh - 1.001);
      const x0 = px | 0, y0 = py | 0, fx = px - x0, fy = py - y0, i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4, p = (y * W + x) * 4;
      for (let c = 0; c < 3; c++) od[p + c] = (sd[i00 + c] * (1 - fx) + sd[i10 + c] * fx) * (1 - fy) + (sd[i01 + c] * (1 - fx) + sd[i11 + c] * fx) * fy;
      od[p + 3] = 255; } }
  ox.putImageData(o, 0, 0); return oc;
}
function rotate(c, quarter) {
  quarter = ((quarter % 4) + 4) % 4; if (!quarter) return c;
  const o = quarter % 2 ? canvas(c.height, c.width) : canvas(c.width, c.height), x = ctx2d(o);
  x.translate(o.width / 2, o.height / 2); x.rotate((quarter * Math.PI) / 2); x.drawImage(c, -c.width / 2, -c.height / 2); return o;
}

/* ---------------- scan looks ---------------- */
// Paper brightness at each pixel: max-filter a small copy (removes the text), blur, scale back up
function paperLight(lum, W, H) {
  const k = Math.min(1, 160 / Math.max(W, H)), w = Math.max(4, Math.round(W * k)), h = Math.max(4, Math.round(H * k));
  const small = new Float32Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 0;
    const x0 = Math.floor((x / w) * W), x1 = Math.max(x0 + 1, Math.floor(((x + 1) / w) * W)), y0 = Math.floor((y / h) * H), y1 = Math.max(y0 + 1, Math.floor(((y + 1) / h) * H));
    for (let yy = y0; yy < y1; yy += 2) for (let xx = x0; xx < x1; xx += 2) { const v = lum[yy * W + xx]; if (v > m) m = v; }
    small[y * w + x] = m; }
  let mx = small; // spread the brightest values a little so thick text and photos don't darken the paper estimate
  for (let r = 0; r < 2; r++) { const t = new Float32Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { let m = 0; for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) { const xx = clamp(x + dx, 0, w - 1), yy = clamp(y + dy, 0, h - 1); m = Math.max(m, mx[yy * w + xx]); } t[y * w + x] = m; }
    mx = t; }
  const bl = boxBlur(mx, w, h, 2), out = new Float32Array(W * H);
  for (let y = 0; y < H; y++) { const fy = clamp((y / H) * h - 0.5, 0, h - 1.001), y0 = fy | 0, ty = fy - y0;
    for (let x = 0; x < W; x++) { const fx = clamp((x / W) * w - 0.5, 0, w - 1.001), x0 = fx | 0, tx = fx - x0, i = y0 * w + x0;
      out[y * W + x] = (bl[i] * (1 - tx) + bl[i + 1] * tx) * (1 - ty) + (bl[i + w] * (1 - tx) + bl[i + w + 1] * tx) * ty; } }
  return out;
}
// Fold cleaner. Folds and creases leave a narrow band of grey shading on the paper. Neutral (grey/white) paper is
// averaged on a fine grid and a coarse grid; where the fine one is darker, that is a fold or wrinkle shadow, and the
// paper light there is lowered by the same amount so the band comes out white. Coloured printing, photos and text are
// never counted as paper, so they are not changed. Returns a multiplier (1 = no fold) for the paper light.
function foldShade(lum, W, H, sat) {
  const N = W * H, samp = [];
  for (let i = 0; i < N; i += Math.max(1, Math.floor(N / 30000))) samp.push(lum[i]);
  samp.sort((a, b) => a - b);
  const P = Math.max(60, samp[Math.floor(samp.length * 0.9)] || 200);
  const isPaper = (i) => lum[i] > 0.6 * P && sat[i] < 26;
  const grid = (cells, r) => {
    const k = Math.min(1, cells / Math.max(W, H)), w = Math.max(3, Math.round(W * k)), h = Math.max(3, Math.round(H * k));
    let S = new Float32Array(w * h), M = new Float32Array(w * h);
    for (let y = 0; y < H; y += 2) { const gy = Math.min(h - 1, Math.floor((y / H) * h));
      for (let x = 0; x < W; x += 2) { const i = y * W + x; if (!isPaper(i)) continue; const g = gy * w + Math.min(w - 1, Math.floor((x / W) * w)); S[g] += lum[i]; M[g]++; } }
    S = boxBlur(S, w, h, r); M = boxBlur(M, w, h, r);
    return { w, h, S, M, cellPx: (W * H) / (w * h) / 4 };
  };
  const fine = grid(300, 2), coarse = grid(40, 2);
  const val = (g, x, y) => {
    const fx = clamp((x / W) * g.w - 0.5, 0, g.w - 1.001), fy = clamp((y / H) * g.h - 0.5, 0, g.h - 1.001), x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, i = y0 * g.w + x0;
    const L = (a) => (a[i] * (1 - tx) + a[i + 1] * tx) * (1 - ty) + (a[i + g.w] * (1 - tx) + a[i + g.w + 1] * tx) * ty;
    const s = L(g.S), m = L(g.M); return [m > 0.01 ? s / m : 0, clamp(m / (g.cellPx * 0.25), 0, 1)];
  };
  const out = new Float32Array(N);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const [f, fw] = val(fine, x, y), [c, cw] = val(coarse, x, y);
    const r = c > 0 && f > 0 ? clamp(f / c, 0.6, 1) : 1;
    out[y * W + x] = 1 - fw * cw * (1 - r);
  }
  return out;
}
const LOOKS = [["original", "Original"], ["colour", "Colour scan"], ["grey", "Greyscale"], ["bw", "Black & white"]];
function applyLook(c, look, strength = 1) {
  if (look === "original") return c;
  const W = c.width, H = c.height, x = ctx2d(c), img = x.getImageData(0, 0, W, H), d = img.data, n = W * H;
  const o = canvas(W, H), ox = ctx2d(o), oi = ox.createImageData(W, H), od = oi.data;
  const lum = new Float32Array(n), sat = new Float32Array(n);
  for (let i = 0, p = 0; i < n; i++, p += 4) { lum[i] = 0.299 * d[p] + 0.587 * d[p + 1] + 0.114 * d[p + 2]; sat[i] = Math.max(d[p], d[p + 1], d[p + 2]) - Math.min(d[p], d[p + 1], d[p + 2]); }
  // The first version's scan look (paper light, white point, colours), with the fold cleaner on top
  const bg = paperLight(lum, W, H), shade = foldShade(lum, W, H, sat);
  for (let i = 0; i < n; i++) bg[i] *= shade[i];
  // ink level: a dark percentile after normalising, so faint pencil and dark print both stretch to a full range
  const norm = new Float32Array(n); for (let i = 0; i < n; i++) norm[i] = clamp(lum[i] / Math.max(40, bg[i]), 0, 1.2);
  const samp = []; for (let i = 0; i < n; i += Math.max(1, Math.floor(n / 20000))) samp.push(norm[i]); samp.sort((a, b) => a - b);
  const ink = clamp(samp[Math.floor(samp.length * 0.01)] || 0, 0, 0.7);
  const stretch = (v) => clamp((v - ink) / (0.92 - ink), 0, 1); // paper above ~92% of its local light becomes pure white
  for (let i = 0, p = 0; i < n; i++, p += 4) {
    const f = Math.max(40, bg[i]);
    if (look === "colour") {
      for (let ch = 0; ch < 3; ch++) { const v = stretch(clamp(d[p + ch] / f, 0, 1.2)); od[p + ch] = 255 * Math.pow(v, 1 + 0.25 * strength); }
    } else if (look === "grey") {
      const v = stretch(norm[i]); od[p] = od[p + 1] = od[p + 2] = 255 * Math.pow(v, 1 + 0.35 * strength);
    } else { // black & white with a soft edge so letters stay smooth
      const v = stretch(norm[i]), t = 0.62 + 0.08 * (1 - strength), s = clamp((v - t) / 0.12 + 0.5, 0, 1);
      od[p] = od[p + 1] = od[p + 2] = 255 * s;
    }
    od[p + 3] = 255;
  }
  cleanEdges(od, W, H);
  ox.putImageData(oi, 0, 0); return o;
}

// Dark strips and wedges of table or scanner lid left along the page's edges become white: dark pixels joined to the
// edge, inside a band 6% of the page wide. Text never touches the very edge of a page, so it is kept.
function cleanEdges(od, W, H) {
  const band = Math.max(4, Math.round(Math.min(W, H) * 0.06)), N = W * H, seen = new Uint8Array(N), st = new Int32Array(N); let n = 0;
  const lumAt = (i) => { const p = i * 4; return 0.299 * od[p] + 0.587 * od[p + 1] + 0.114 * od[p + 2]; };
  const dark = (i, seed) => lumAt(i) < (seed ? 110 : 170); // starts on truly dark edge pixels, then follows the strip's grey fringe
  const inBand = (x, y) => x < band || y < band || x >= W - band || y >= H - band;
  const push = (x, y, seed) => { if (x < 0 || y < 0 || x >= W || y >= H) return; const i = y * W + x; if (seen[i] || !inBand(x, y) || !dark(i, seed)) return; seen[i] = 1; st[n++] = i; };
  for (let x = 0; x < W; x++) { push(x, 0, true); push(x, H - 1, true); }
  for (let y = 0; y < H; y++) { push(0, y, true); push(W - 1, y, true); }
  let count = 0;
  while (n) { const i = st[--n], x = i % W, y = (i - x) / W; count++; push(x + 1, y); push(x - 1, y); push(x, y + 1); push(x, y - 1); }
  if (!count) return;
  // whiten what was found plus a 2-pixel fringe (the soft grey edge of the strip)
  for (let i = 0; i < N; i++) { if (!seen[i]) continue; const x = i % W, y = (i - x) / W;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) { const xx = x + dx, yy = y + dy; if (xx < 0 || yy < 0 || xx >= W || yy >= H || !inBand(xx, yy)) continue; const p = (yy * W + xx) * 4; od[p] = od[p + 1] = od[p + 2] = 255; } }
}

/* ---------------- pages and PDF ---------------- */
let ROOT = null, gen = 0;
const S = { pages: [], sel: -1, look: "colour", size: "fit", quality: "0.85", name: "", busy: "", err: "" };
let nextId = 1;
async function fileToSources(file) {
  const buf = new Uint8Array(await file.arrayBuffer());
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name) || String.fromCharCode(...buf.subarray(0, 5)) === "%PDF-";
  const base = String(file.name || "page").replace(/\.[^.]+$/, "");
  if (isPdf) {
    const lib = await pdfjs(), task = lib.getDocument({ data: buf, isEvalSupported: false }), doc = await task.promise, out = [];
    try {
      for (let i = 1; i <= doc.numPages; i++) {
        const pg = await doc.getPage(i), vp0 = pg.getViewport({ scale: 1 }), scale = Math.min(3, 2400 / Math.max(vp0.width, vp0.height));
        const vp = pg.getViewport({ scale }), c = canvas(vp.width, vp.height), x = ctx2d(c);
        x.fillStyle = "#fff"; x.fillRect(0, 0, c.width, c.height);
        await pg.render({ canvasContext: x, viewport: vp }).promise; pg.cleanup();
        out.push({ src: c, label: `${base} · page ${i}` }); await tick();
      }
    } finally { try { await task.destroy(); } catch (e) {} }
    return out;
  }
  const bmp = await createImageBitmap(new Blob([buf], { type: file.type || "image/jpeg" }), { imageOrientation: "from-image" });
  const k = Math.min(1, 4000 / Math.max(bmp.width, bmp.height)), c = canvas(bmp.width * k, bmp.height * k);
  ctx2d(c).drawImage(bmp, 0, 0, c.width, c.height); bmp.close && bmp.close();
  return [{ src: c, label: base }];
}
function process(p) {
  const flat = rotate(warp(p.src, p.quad), p.rot);
  p.flat = flat; p.out = applyLook(flat, p.look ?? S.look, p.strength ?? 1);
  p.thumb = thumbOf(p.out);
}
function thumbOf(c) { const k = 220 / Math.max(c.width, c.height), t = canvas(c.width * k, c.height * k), x = ctx2d(t); x.imageSmoothingQuality = "high"; x.drawImage(c, 0, 0, t.width, t.height); return t.toDataURL("image/jpeg", 0.8); }
const toJpeg = (c, q) => new Promise((r) => c.toBlob((b) => r(b), "image/jpeg", q));
async function buildPdf() {
  const L = await pdflib(), pdf = await L.PDFDocument.create(), q = +S.quality;
  const PAGE = { letter: [612, 792], a4: [595.28, 841.89] };
  for (const p of S.pages) {
    const jpg = await (await toJpeg(p.out, q)).arrayBuffer(), im = await pdf.embedJpg(jpg);
    let pw, ph;
    if (S.size === "fit") { // the scan's own shape, at real paper size: long side 11 in, like a Letter scan
      const k = 792 / Math.max(p.out.width, p.out.height); pw = p.out.width * k; ph = p.out.height * k;
    } else { [pw, ph] = PAGE[S.size]; if (p.out.width > p.out.height) [pw, ph] = [ph, pw]; }
    const page = pdf.addPage([pw, ph]), k = Math.min(pw / im.width, ph / im.height), w = im.width * k, h = im.height * k;
    page.drawImage(im, { x: (pw - w) / 2, y: (ph - h) / 2, width: w, height: h });
    await tick();
  }
  pdf.setTitle(S.name || "Scanned document"); pdf.setProducer("WorkerPool doc scanner"); pdf.setCreator("WorkerPool admin");
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
function download(blob, name) { const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
const fileName = () => (S.name || (S.pages[0] && S.pages[0].label) || "scan").replace(/[\\/:*?"<>|]+/g, "_").replace(/\s+·\s+page \d+$/, "").slice(0, 80) || "scan";

/* ---------------- screen ---------------- */
const CSS = `
.ds{display:grid;gap:14px}
.ds .card{background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:16px;display:flex;flex-direction:column;gap:10px;min-width:0}
.ds h3{font-family:var(--display);font-size:1rem;font-weight:600;margin:0}.ds p.sub{margin:-4px 0 0;font-size:.84rem;color:var(--muted)}
.ds-drop{border:2px dashed var(--line);border-radius:14px;padding:22px;text-align:center;color:var(--muted);cursor:pointer;background:var(--bg)}
.ds-drop.on{border-color:var(--accent);background:var(--accent-soft);color:var(--fg)}
.ds-row{display:flex;flex-wrap:wrap;gap:8px;align-items:center}
.ds button,.ds select,.ds input[type=text]{font:inherit;font-size:.86rem;padding:8px 13px;border-radius:999px;border:1px solid var(--line);background:var(--surface);color:var(--fg);cursor:pointer}
.ds input[type=text]{border-radius:10px;cursor:text;min-width:200px}
.ds button.p{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:650}
.ds button[aria-pressed=true]{background:var(--accent-soft);border-color:var(--accent);font-weight:650}
.ds button:disabled{opacity:.5;cursor:default}
.ds-strip{display:flex;gap:10px;overflow-x:auto;padding:4px 2px 8px}
.ds-th{flex:none;width:120px;display:flex;flex-direction:column;gap:4px;align-items:center;font-size:.74rem;color:var(--muted);cursor:pointer;border:2px solid transparent;border-radius:12px;padding:6px;background:var(--bg)}
.ds-th[aria-current=true]{border-color:var(--accent)}
.ds-th img{max-width:104px;max-height:140px;box-shadow:0 1px 4px rgba(0,0,0,.18);background:#fff}
.ds-th .n{font-weight:700;color:var(--fg)}.ds-th .warn{color:#b3412e}
.ds-ed{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(0,1fr);gap:14px}
@media(max-width:900px){.ds-ed{grid-template-columns:1fr}}
.ds-stage{position:relative;touch-action:none;user-select:none;background:#2b2f2e;border-radius:12px;overflow:hidden;display:flex;justify-content:center}
.ds-stage canvas{display:block;max-width:100%;max-height:70vh}
.ds-stage svg{position:absolute;inset:0;width:100%;height:100%;pointer-events:none}
.ds-h{position:absolute;width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;border:3px solid #5fe0c4;background:rgba(20,48,44,.35);cursor:grab;touch-action:none;box-shadow:0 0 0 2px rgba(0,0,0,.3)}
.ds-h:active{cursor:grabbing}
.ds-res{display:flex;justify-content:center;align-items:flex-start;background:var(--bg);border-radius:12px;padding:10px;min-height:200px}
.ds-res img{max-width:100%;max-height:70vh;box-shadow:0 2px 10px rgba(0,0,0,.2);background:#fff}
.ds-note{font-size:.82rem;color:var(--muted);margin:0}.ds-err{color:#b3412e;font-size:.86rem;margin:0}
.ds-mag{position:absolute;width:150px;height:150px;border-radius:50%;border:3px solid #5fe0c4;pointer-events:none;box-shadow:0 4px 14px rgba(0,0,0,.45);display:none;z-index:3;background:#222}`;

function mount(body) {
  ROOT = document.createElement("div"); ROOT.className = "ds";
  if (!document.getElementById("dsCss")) { const st = document.createElement("style"); st.id = "dsCss"; st.textContent = CSS; document.head.appendChild(st); }
  body.innerHTML = ""; body.appendChild(ROOT); render();
}
function render() {
  if (!ROOT) return;
  const P = S.pages, cur = P[S.sel];
  ROOT.innerHTML = `
  <div class="card"><h3>Doc scanner</h3><p class="sub">Photos or PDFs of documents in, straight scanned pages and one PDF out. The edges are found for you; drag the corners if they're off. Nothing leaves this browser.</p>
    <label class="ds-drop" id="dsDrop"><input type="file" id="dsFile" accept="image/*,.pdf,application/pdf" multiple hidden>
      <b>Drop photos or PDFs here</b> or click to choose · JPG, PNG, HEIC (if your browser opens it), WEBP, PDF · several at once</label>
    ${S.busy ? `<p class="ds-note">${esc(S.busy)}</p>` : ""}${S.err ? `<p class="ds-err">${esc(S.err)}</p>` : ""}
  </div>
  ${P.length ? `<div class="card"><div class="ds-row" style="justify-content:space-between"><h3>${P.length} page${P.length === 1 ? "" : "s"}</h3>
      <div class="ds-row"><span class="ds-note">Look for all pages:</span>${LOOKS.map(([k, l]) => `<button type="button" data-all="${k}" aria-pressed="${S.look === k && P.every((p) => (p.look ?? S.look) === k)}">${l}</button>`).join("")}</div></div>
    <div class="ds-strip">${P.map((p, i) => `<div class="ds-th" data-sel="${i}" aria-current="${i === S.sel}"><img src="${p.thumb}" alt=""><span class="n">Page ${i + 1}</span><span>${p.found ? "Edges found" : `<span class="warn">Check corners</span>`}</span></div>`).join("")}</div>
  </div>` : ""}
  ${cur ? `<div class="card"><div class="ds-row" style="justify-content:space-between"><h3>Page ${S.sel + 1} <span class="ds-note" style="font-weight:400">${esc(cur.label)}</span></h3>
      <div class="ds-row"><button type="button" data-act="up" ${S.sel ? "" : "disabled"}>← Move</button><button type="button" data-act="down" ${S.sel < P.length - 1 ? "" : "disabled"}>Move →</button><button type="button" data-act="del">Delete page</button></div></div>
    <div class="ds-ed">
      <div><div class="ds-stage" id="dsStage"><canvas id="dsSrc"></canvas><svg id="dsSvg"></svg><canvas class="ds-mag" id="dsMag" width="300" height="300"></canvas></div>
        <div class="ds-row" style="margin-top:8px"><button type="button" data-act="auto">Auto-detect edges</button><button type="button" data-act="full">Whole picture</button><button type="button" class="p" data-act="apply">Apply corners</button></div>
        <p class="ds-note" style="margin-top:6px">${cur.found ? "Edges found automatically." : "Couldn't find the edges clearly."} Drag the four corners onto the document's corners, then Apply.</p></div>
      <div><div class="ds-res"><img id="dsOut" alt="Scanned page" src="${cur.out.toDataURL("image/jpeg", 0.85)}"></div>
        <div class="ds-row" style="margin-top:8px">${LOOKS.map(([k, l]) => `<button type="button" data-look="${k}" aria-pressed="${(cur.look ?? S.look) === k}">${l}</button>`).join("")}</div>
        <div class="ds-row" style="margin-top:6px"><button type="button" data-act="rl">⟲ Rotate left</button><button type="button" data-act="rr">⟳ Rotate right</button>
          <label class="ds-note">Strength <input type="range" id="dsStr" min="0" max="2" step="0.1" value="${cur.strength ?? 1}"></label>
          <button type="button" data-act="jpg">Save page as JPG</button></div></div>
    </div></div>` : ""}
  ${P.length ? `<div class="card"><h3>Make the PDF</h3>
    <div class="ds-row"><input type="text" id="dsName" placeholder="File name" value="${esc(S.name || fileName())}">
      <select id="dsSize"><option value="fit"${S.size === "fit" ? " selected" : ""}>Page size: same shape as the scan</option><option value="letter"${S.size === "letter" ? " selected" : ""}>Letter (8.5 × 11 in)</option><option value="a4"${S.size === "a4" ? " selected" : ""}>A4</option></select>
      <select id="dsQ"><option value="0.92"${S.quality === "0.92" ? " selected" : ""}>Best quality</option><option value="0.85"${S.quality === "0.85" ? " selected" : ""}>Good quality</option><option value="0.7"${S.quality === "0.7" ? " selected" : ""}>Smaller file</option></select>
      <button type="button" class="p" data-act="pdf">Download PDF (${P.length} page${P.length === 1 ? "" : "s"})</button><button type="button" data-act="clear">Start over</button></div>
    <p class="ds-note">Tip: IRCC's portal takes files up to 4 MB. Use "Smaller file" or Greyscale for long documents.</p></div>` : ""}`;
  wire();
  if (cur) drawEditor(cur);
}
function wire() {
  const drop = ROOT.querySelector("#dsDrop"), inp = ROOT.querySelector("#dsFile");
  inp.onchange = () => { addFiles([...inp.files]); inp.value = ""; };
  ["dragenter", "dragover"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add("on"); }));
  ["dragleave", "drop"].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove("on"); }));
  drop.addEventListener("drop", (e) => addFiles([...(e.dataTransfer.files || [])]));
  ROOT.querySelectorAll("[data-sel]").forEach((el) => el.onclick = () => { S.sel = +el.dataset.sel; render(); });
  ROOT.querySelectorAll("[data-all]").forEach((el) => el.onclick = () => busy("Changing the look…", () => { S.look = el.dataset.all; S.pages.forEach((p) => { p.look = S.look; p.out = applyLook(p.flat, p.look, p.strength ?? 1); p.thumb = thumbOf(p.out); }); }));
  ROOT.querySelectorAll("[data-look]").forEach((el) => el.onclick = () => busy("", () => { const p = S.pages[S.sel]; p.look = el.dataset.look; p.out = applyLook(p.flat, p.look, p.strength ?? 1); p.thumb = thumbOf(p.out); }));
  const str = ROOT.querySelector("#dsStr"); if (str) str.onchange = () => busy("", () => { const p = S.pages[S.sel]; p.strength = +str.value; p.out = applyLook(p.flat, p.look ?? S.look, p.strength); p.thumb = thumbOf(p.out); });
  const nm = ROOT.querySelector("#dsName"); if (nm) nm.oninput = () => { S.name = nm.value; };
  const sz = ROOT.querySelector("#dsSize"); if (sz) sz.onchange = () => { S.size = sz.value; };
  const q = ROOT.querySelector("#dsQ"); if (q) q.onchange = () => { S.quality = q.value; };
  ROOT.querySelectorAll("[data-act]").forEach((el) => el.onclick = () => act(el.dataset.act));
}
async function busy(msg, fn) {
  S.busy = msg; S.err = ""; if (msg) render(); await tick();
  try { await fn(); } catch (e) { S.err = (e && e.message) || "Something went wrong."; }
  S.busy = ""; render();
}
async function addFiles(files) {
  if (!files.length) return;
  const g = gen;
  await busy(`Reading ${files.length} file${files.length === 1 ? "" : "s"}…`, async () => {
    for (const f of files) {
      let srcs;
      try { srcs = await fileToSources(f); } catch (e) { S.err = `Couldn't open ${f.name}. Use a JPG, PNG, WEBP or PDF.`; continue; }
      for (const s of srcs) {
        if (g !== gen) return;
        S.busy = `Finding the edges of ${s.label}…`; render(); await tick();
        const d = detect(s.src);
        const p = { id: nextId++, src: s.src, label: s.label, quad: d.quad, found: d.found, rot: 0, look: S.look, strength: 1 };
        process(p); S.pages.push(p); if (S.sel < 0) S.sel = 0;
      }
    }
  });
}
async function act(a) {
  const P = S.pages, p = P[S.sel];
  if (a === "pdf") return busy("Making the PDF…", async () => { const b = await buildPdf(); download(b, fileName() + ".pdf"); S.err = ""; });
  if (a === "clear") { gen++; S.pages = []; S.sel = -1; S.name = ""; S.err = ""; render(); return; }
  if (!p) return;
  if (a === "jpg") return busy("", async () => download(await toJpeg(p.out, 0.92), `${fileName()} page ${S.sel + 1}.jpg`));
  if (a === "del") { P.splice(S.sel, 1); S.sel = Math.min(S.sel, P.length - 1); render(); return; }
  if (a === "up" || a === "down") { const j = S.sel + (a === "up" ? -1 : 1); [P[S.sel], P[j]] = [P[j], P[S.sel]]; S.sel = j; render(); return; }
  if (a === "rl" || a === "rr") return busy("", () => { p.rot = (p.rot + (a === "rr" ? 1 : 3)) % 4; process(p); });
  if (a === "auto") return busy("Finding the edges…", () => { const d = detect(p.src); p.quad = d.quad; p.found = d.found; process(p); });
  if (a === "full") return busy("", () => { p.quad = [[0, 0], [p.src.width, 0], [p.src.width, p.src.height], [0, p.src.height]]; process(p); });
  if (a === "apply") return busy("Straightening…", () => { p.found = true; process(p); });
}
// Corner editor: the picture with the four corners, draggable; a magnifier helps place them exactly
function drawEditor(p) {
  const stage = ROOT.querySelector("#dsStage"), c = ROOT.querySelector("#dsSrc"), svg = ROOT.querySelector("#dsSvg"), mag = ROOT.querySelector("#dsMag");
  const k = Math.min(1, 1400 / Math.max(p.src.width, p.src.height));
  c.width = Math.round(p.src.width * k); c.height = Math.round(p.src.height * k); ctx2d(c).drawImage(p.src, 0, 0, c.width, c.height);
  // Magnifier: 4× view of the picture around the corner being dragged, with the sides and a crosshair drawn on top,
  // shown in the corner of the picture farthest from the pointer so it never hides the corner being placed
  const magX = mag.getContext("2d"), MS = mag.width, Z = 4;
  const drawMag = (i) => {
    const kc = c.width / p.src.width, cx = p.quad[i][0] * kc, cy = p.quad[i][1] * kc, half = MS / 2 / Z;
    magX.save(); magX.clearRect(0, 0, MS, MS); magX.fillStyle = "#222"; magX.fillRect(0, 0, MS, MS);
    magX.imageSmoothingQuality = "high"; magX.drawImage(c, cx - half, cy - half, half * 2, half * 2, 0, 0, MS, MS);
    const to = ([x, y]) => [(x * kc - cx) * Z + MS / 2, (y * kc - cy) * Z + MS / 2];
    magX.lineWidth = 4; magX.strokeStyle = "#5fe0c4"; magX.beginPath();
    p.quad.forEach((q, j) => { const [x, y] = to(q); j ? magX.lineTo(x, y) : magX.moveTo(x, y); }); magX.closePath(); magX.stroke();
    magX.lineWidth = 2; magX.strokeStyle = "rgba(255,255,255,.95)"; magX.beginPath();
    magX.moveTo(MS / 2 - 26, MS / 2); magX.lineTo(MS / 2 + 26, MS / 2); magX.moveTo(MS / 2, MS / 2 - 26); magX.lineTo(MS / 2, MS / 2 + 26); magX.stroke();
    magX.strokeStyle = "#ff5a5a"; magX.lineWidth = 3; magX.beginPath(); magX.arc(MS / 2, MS / 2, 7, 0, Math.PI * 2); magX.stroke(); magX.restore();
  };
  const handles = p.quad.map(() => { const h = document.createElement("div"); h.className = "ds-h"; stage.appendChild(h); return h; });
  const scale = () => c.getBoundingClientRect().width / p.src.width;
  const place = () => {
    const r = c.getBoundingClientRect(), sr = stage.getBoundingClientRect(), s = scale(), ox = r.left - sr.left, oy = r.top - sr.top;
    handles.forEach((h, i) => { h.style.left = ox + p.quad[i][0] * s + "px"; h.style.top = oy + p.quad[i][1] * s + "px"; });
    svg.setAttribute("viewBox", `0 0 ${sr.width} ${sr.height}`);
    const pts = p.quad.map(([x, y]) => `${ox + x * s},${oy + y * s}`).join(" ");
    svg.innerHTML = `<polygon points="${pts}" fill="rgba(95,224,196,.16)" stroke="#5fe0c4" stroke-width="2.5"/>`;
  };
  handles.forEach((h, i) => {
    h.onpointerdown = (e) => {
      e.preventDefault(); h.setPointerCapture(e.pointerId);
      const move = (ev) => {
        const r = c.getBoundingClientRect(), s = scale();
        p.quad[i] = [clamp((ev.clientX - r.left) / s, 0, p.src.width), clamp((ev.clientY - r.top) / s, 0, p.src.height)];
        place();
        const sr = stage.getBoundingClientRect(), px = ev.clientX - sr.left, py = ev.clientY - sr.top, pad = 10, sz = 150;
        mag.style.display = "block";
        mag.style.left = (px < sr.width / 2 ? sr.width - sz - pad : pad) + "px";
        mag.style.top = (py < sr.height / 2 ? sr.height - sz - pad : pad) + "px";
        drawMag(i);
      };
      const up = () => { h.removeEventListener("pointermove", move); h.removeEventListener("pointerup", up); h.removeEventListener("pointercancel", up); mag.style.display = "none";
        busy("", () => { p.found = true; process(p); }); };
      h.addEventListener("pointermove", move); h.addEventListener("pointerup", up); h.addEventListener("pointercancel", up);
    };
  });
  requestAnimationFrame(place);
  new ResizeObserver(place).observe(c);
}

async function load(key, body) {
  if (ROOT && body.contains(ROOT)) return; // the console refreshes tabs every minute; keep the pages that are open
  if (ROOT) { body.innerHTML = ""; body.appendChild(ROOT); render(); return; }
  mount(body);
}
function leave() { gen++; ROOT = null; S.pages = []; S.sel = -1; S.name = ""; S.err = ""; S.busy = ""; } // on lock: forget every page
window.WPDocScan = { load, leave, _test: { detect, warp, applyLook, rotate, squareToQuad, outSize, maxQuad, hull, orderCorners, otsu, buildPdf, S, process } };
})();
