/* One way to match a search box against a row, for every list in the admin, the partner portal, eSign and Lead Desk.
   WPFind(q, value, value, [values]…) → true when every word typed is somewhere in the row, in any order and not necessarily
   next to each other ("manpreet grewal" finds "Manpreet Kaur Grewal"), ignoring accents, or when a phone number typed any
   way (604 555 0100, 604-555-0100) is in the row. An empty search matches everything. */
(function (g) {
  const flat = (s) => String(s == null ? "" : s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  g.WPFind = function (q, ...vals) {
    q = flat(q).trim(); if (!q) return true;
    const v = vals.flat(3).filter((x) => x != null && x !== ""), hay = v.map(flat).join(" \n ");
    if (q.split(/\s+/).every((w) => hay.includes(w))) return true;
    const d = q.replace(/\D/g, "");
    return d.length >= 3 && /^[\d\s()+.\-]+$/.test(q) && v.some((x) => String(x).replace(/\D/g, "").includes(d));
  };
})(typeof window !== "undefined" ? window : globalThis);
