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

// Boxes (bundles / Discovery Sets) keep a count of what goes inside them,
// e.g. "3 Discovery Set" → 2 × White Veil · 2 × Island Blush · …
function addBox(map, title, qty) {
  const name = clean(title) || "Box";
  const key = name.toLowerCase();
  let box = map.get(key);
  if (!box) {
    box = { name, qty: 0, contents: new Map() };
    map.set(key, box);
  }
  box.qty += qty;
  return box;
}

function addContent(box, title, qty, isSample) {
  const { base } = splitName(title, "");
  const name = (base || clean(title)) + (isSample ? " (tester)" : "");
  if (!name.trim()) return;
  const key = name.toLowerCase();
  const cur = box.contents.get(key);
  if (cur) cur.n += qty;
  else box.contents.set(key, { name, n: qty });
}

function finishBoxes(map) {
  return [...map.values()]
    .map((b) => ({
      name: b.name,
      qty: b.qty,
      detail: [...b.contents.values()]
        .sort((x, y) => y.n - x.n || x.name.localeCompare(y.name))
        .map((c) => `${c.n} × ${c.name}`)
        .join(" · "),
    }))
    .sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));
}

export function buildPickList(orders) {
  const items = new Map(); // every perfume/product, sizes + samples combined
  const boxes = new Map(); // bundles and sets, to know how many boxes to pack

  for (const order of orders || []) {
    for (const it of order.items || []) {
      const qty = Math.max(1, Number(it.quantity) || 1);
      if (it.isBundle) {
        const box = addBox(boxes, it.title, qty);
        for (const c of it.components || []) {
          add(items, c.title, "", qty, c.kind === "sample");
          addContent(box, c.title, qty, c.kind === "sample");
        }
      } else if (it.isCustomSet) {
        const box = addBox(boxes, it.title, qty);
        for (const s of it.selectedSamples || []) {
          add(items, s, "", qty, true);
          addContent(box, s, qty, false);
        }
      } else {
        add(items, it.title, it.size, qty, false);
      }
    }
  }

  const sections = [
    { title: "Perfumes & products (all sizes + samples)", rows: finish(items) },
    { title: "Bundles & sets (what goes inside)", rows: finishBoxes(boxes) },
  ].filter((s) => s.rows.length);

  return { sections, orderCount: (orders || []).length };
}
