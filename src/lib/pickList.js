// Item totals: adds up what has to be prepared across a set of orders.
// One line per perfume/product, all sizes and samples combined, with the split shown:
//   White Veil — 8  (5 × 55ml · 2 × 30ml · 1 × sample)
// Bundles are opened up into their pieces and Discovery Sets into their samples.

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

// "White Veil (55ml)" → { base: "White Veil", size: "55ml" }; strips "sample"/"tester" words.
function splitName(title, size) {
  let base = clean(title);
  let sz = clean(size);
  const m = base.match(/^(.*?)\s*\(([^()]*)\)\s*$/);
  if (m && m[1]) {
    base = m[1];
    if (!sz) sz = clean(m[2]);
  }
  base = base.replace(/\s*[-–·]?\s*\b(samples?|testers?)\b\s*$/i, "").trim();
  return { base, size: sz };
}

function add(map, title, size, qty, isSample) {
  const { base, size: sz } = splitName(title, size);
  if (!base) return;
  const key = base.toLowerCase();
  let row = map.get(key);
  if (!row) {
    row = { name: base, qty: 0, parts: new Map() };
    map.set(key, row);
  }
  row.qty += qty;
  const part = isSample ? "sample" : sz || "";
  row.parts.set(part, (row.parts.get(part) || 0) + qty);
}

function finish(map) {
  return [...map.values()]
    .map((r) => {
      const parts = [...r.parts.entries()].sort((a, b) => {
        if (a[0] === "sample") return 1;
        if (b[0] === "sample") return -1;
        return b[1] - a[1];
      });
      // Only show a split when it adds information (more than one kind, or a size/sample label).
      const detail =
        parts.length > 1 || (parts[0] && parts[0][0])
          ? parts.map(([label, n]) => `${n} × ${label || "regular"}`).join(" · ")
          : "";
      return { name: r.name, qty: r.qty, detail };
    })
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

export function buildPickList(orders) {
  const items = new Map(); // every perfume/product, sizes + samples combined
  const boxes = new Map(); // bundles and sets, to know how many boxes to pack

  for (const order of orders || []) {
    for (const it of order.items || []) {
      const qty = Math.max(1, Number(it.quantity) || 1);
      if (it.isBundle) {
        add(boxes, it.title, "", qty, false);
        for (const c of it.components || []) add(items, c.title, "", qty, c.kind === "sample");
      } else if (it.isCustomSet) {
        add(boxes, it.title, "", qty, false);
        for (const s of it.selectedSamples || []) add(items, s, "", qty, true);
      } else {
        add(items, it.title, it.size, qty, false);
      }
    }
  }

  const sections = [
    { title: "Perfumes & products (all sizes + samples)", rows: finish(items) },
    { title: "Bundles & sets (boxes)", rows: finish(boxes).map((r) => ({ ...r, detail: "" })) },
  ].filter((s) => s.rows.length);

  return { sections, orderCount: (orders || []).length };
}
