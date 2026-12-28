// Pick list: adds up what has to be prepared across a set of orders,
// e.g. "5 × White Veil (55ml)", "6 × Coconut Oil". Bundles are opened up into
// their pieces and Discovery Sets into their samples, so every physical item is counted.

const clean = (s) => String(s || "").replace(/\s+/g, " ").trim();

function add(map, label, qty) {
  const name = clean(label);
  if (!name) return;
  const key = name.toLowerCase();
  const cur = map.get(key);
  if (cur) cur.qty += qty;
  else map.set(key, { name, qty });
}

const sorted = (map) =>
  [...map.values()].sort((a, b) => b.qty - a.qty || a.name.localeCompare(b.name));

export function buildPickList(orders) {
  const products = new Map(); // full-size bottles, oils, musks…
  const samples = new Map(); // testers / Discovery Set samples
  const boxes = new Map(); // bundles and sets, to know how many boxes to pack

  for (const order of orders || []) {
    for (const it of order.items || []) {
      const qty = Math.max(1, Number(it.quantity) || 1);
      if (it.isBundle) {
        add(boxes, it.title, qty);
        for (const c of it.components || []) {
          if (c.kind === "sample") add(samples, c.title, qty);
          else add(products, c.title, qty);
        }
      } else if (it.isCustomSet) {
        add(boxes, it.title, qty);
        for (const s of it.selectedSamples || []) add(samples, s, qty);
      } else {
        add(products, it.size ? `${clean(it.title)} (${clean(it.size)})` : it.title, qty);
      }
    }
  }

  const sections = [
    { title: "Products", rows: sorted(products) },
    { title: "Samples / testers", rows: sorted(samples) },
    { title: "Bundles & sets (boxes)", rows: sorted(boxes) },
  ].filter((s) => s.rows.length);

  return { sections, orderCount: (orders || []).length };
}

export function pickListText({ sections, orderCount }) {
  const lines = [`Pick list · ${orderCount} order(s)`];
  for (const s of sections) {
    lines.push("", `${s.title}:`);
    for (const r of s.rows) lines.push(`${r.qty} × ${r.name}`);
  }
  return lines.join("\n");
}
