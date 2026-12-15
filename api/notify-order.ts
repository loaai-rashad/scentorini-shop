// Vercel Serverless Function (Node): POST /api/notify-order
//
//   { orderId }               → alert the team about a new order
//   { test: true, deviceId }  → send a test notification to one device
//
// Alerts go to:
//   • every device that turned on notifications in Admin → Notifications
//     (Web Push; devices are stored in Firestore "adminDevices")
//   • Telegram, only if TELEGRAM_BOT_TOKEN and TELEGRAM_CHAT_IDS are set
//
// Called by the checkout right after the order is saved (fire-and-forget, so it can
// never block or break a purchase). The alert is built from the order as stored in
// Firestore, not from what the browser sends. Each order is announced once
// (adminNotified is set on the order), and only within 15 minutes of being placed.
//
// Environment (Vercel → Settings → Environment Variables):
//   VAPID_PRIVATE_KEY   — required for push (its public half is VAPID_PUBLIC_KEY below)
//   TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_IDS — optional
//
// Self-contained on purpose (no imports from ./_lib): the Node runtime runs ESM,
// where extensionless relative imports don't resolve.

import webpush from "web-push";

const PROJECT_ID = "scentorini-3562b";
const FS_BASE = `https://firestore.googleapis.com/v1/projects/${PROJECT_ID}/databases/(default)/documents`;
const SITE = "https://scentorini-shop.vercel.app";
const VAPID_PUBLIC_KEY = "BDdOLBUYawyakKJ0zot22SZ3k8BJ4_pnBw6AGYmvwI5nL0t0ohAmisweVChWVavecwlEFIUw-md-wR5pJKArs2Q";

// --- Firestore REST helpers ---
function fieldValue(f: any): any {
  if (!f || typeof f !== "object") return undefined;
  if ("stringValue" in f) return f.stringValue;
  if ("integerValue" in f) return Number(f.integerValue);
  if ("doubleValue" in f) return Number(f.doubleValue);
  if ("booleanValue" in f) return f.booleanValue;
  if ("timestampValue" in f) return f.timestampValue;
  if ("nullValue" in f) return null;
  if ("arrayValue" in f) return (f.arrayValue.values || []).map(fieldValue);
  if ("mapValue" in f) return fields(f.mapValue.fields || {});
  return undefined;
}
function fields(obj: Record<string, any>) {
  const out: Record<string, any> = {};
  for (const k of Object.keys(obj || {})) out[k] = fieldValue(obj[k]);
  return out;
}
const toDoc = (d: any): Record<string, any> => ({ id: String(d.name || "").split("/").pop(), ...fields(d.fields || {}) });

async function getDoc(path: string) {
  const r = await fetch(`${FS_BASE}/${path}`);
  if (!r.ok) return null;
  const j: any = await r.json();
  return j && j.fields ? toDoc(j) : null;
}
async function listDocs(collection: string) {
  const r = await fetch(`${FS_BASE}/${collection}?pageSize=100`);
  if (!r.ok) return [];
  const j: any = await r.json();
  return (j.documents || []).map(toDoc);
}

// --- Message ---
const money = (n: unknown) => `EGP ${Math.round(Number(n) || 0).toLocaleString("en-US")}`;
function itemNames(o: Record<string, any>): string {
  return (o.items || [])
    .map((it: any) => {
      const t = String(it.title || "").trim();
      if (it.isBundle) return `${t}: ${(it.components || []).map((c: any) => String(c.title || "").trim()).join(", ")}`;
      if (it.isCustomSet) return `${t} (${(it.selectedSamples || []).join(", ")})`;
      const q = Number(it.quantity) || 1;
      return q > 1 ? `${t} ×${q}` : t;
    })
    .join(" · ");
}
const escHtml = (s: unknown) => String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

// --- Senders ---
async function sendPush(devices: any[], payload: Record<string, any>) {
  const priv = process.env.VAPID_PRIVATE_KEY || "";
  if (!priv) return { sent: 0, error: "VAPID_PRIVATE_KEY not set" };
  webpush.setVapidDetails(SITE, VAPID_PUBLIC_KEY, priv);
  let sent = 0;
  await Promise.all(
    devices.map(async (d) => {
      const sub = d.subscription;
      if (!sub?.endpoint || !sub?.keys?.p256dh || !sub?.keys?.auth) return;
      try {
        await webpush.sendNotification(sub, JSON.stringify(payload), { TTL: 24 * 3600, urgency: "high" });
        sent++;
      } catch (e: any) {
        // The device unsubscribed or the app was removed: forget it.
        if (e?.statusCode === 404 || e?.statusCode === 410) await fetch(`${FS_BASE}/adminDevices/${d.id}`, { method: "DELETE" }).catch(() => null);
        else console.error("push failed", d.id, e?.statusCode, e?.body || e?.message);
      }
    })
  );
  return { sent };
}

async function sendTelegram(text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN || "";
  const chats = String(process.env.TELEGRAM_CHAT_IDS || "").split(",").map((s) => s.trim()).filter(Boolean);
  if (!token || !chats.length) return 0;
  const ok = await Promise.all(
    chats.map((chat_id) =>
      fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ chat_id, text, parse_mode: "HTML", disable_web_page_preview: true }),
      }).then((r) => r.ok, () => false)
    )
  );
  return ok.filter(Boolean).length;
}

export default async function handler(req: any, res: any) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "POST") return res.status(405).json({ ok: false });
  let body: any = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch {
      body = {};
    }
  }
  body = body || {};

  // Test notification to one device.
  if (body.test) {
    const id = String(body.deviceId || "");
    if (!/^[a-f0-9]{16,64}$/.test(id)) return res.status(400).json({ ok: false });
    const device = await getDoc(`adminDevices/${id}`);
    if (!device) return res.status(404).json({ ok: false, error: "device not found" });
    const r = await sendPush([device], { title: "Notifications are on ✅", body: "You'll get an alert like this for every new order.", tag: "test", url: "/admin" });
    return res.status(200).json({ ok: true, ...r });
  }

  const orderId = String(body.orderId || "");
  if (!/^[A-Za-z0-9]{10,40}$/.test(orderId)) return res.status(400).json({ ok: false });
  const order = await getDoc(`orders/${orderId}`);
  if (!order) return res.status(404).json({ ok: false, error: "not found" });
  if (order.adminNotified) return res.status(200).json({ ok: true, skipped: "already sent" });
  const placed = Date.parse(order.createdAt || "");
  if (!placed || Date.now() - placed > 15 * 60 * 1000) return res.status(200).json({ ok: true, skipped: "too old" });

  // Mark first, so a repeated call can't announce it twice.
  await fetch(`${FS_BASE}/orders/${orderId}?updateMask.fieldPaths=adminNotified`, {
    method: "PATCH",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ fields: { adminNotified: { booleanValue: true } } }),
  }).catch(() => null);

  const items = itemNames(order);
  const where = String(order.governorate || "").trim();
  const pay = String(order.paymentMethod || "COD");
  const push = await sendPush(await listDocs("adminDevices"), {
    title: `🛍️ New order — ${money(order.total)}`,
    body: [items, [String(order.customerName || "").trim(), where, pay].filter(Boolean).join(" · ")].filter(Boolean).join("\n"),
    tag: `order-${orderId}`,
    url: "/admin",
  });
  const telegram = await sendTelegram(
    [
      `🛍️ <b>New order — ${money(order.total)}</b>`,
      escHtml(items),
      `👤 ${escHtml(order.customerName)} · 📞 ${escHtml(order.phoneNumber)}`,
      `📍 ${escHtml(where)} · 💳 ${escHtml(pay)}${order.promoCode ? ` · code ${escHtml(order.promoCode)}` : ""}`,
      `<a href="${SITE}/admin">Open admin</a>`,
    ].join("\n")
  );
  return res.status(200).json({ ok: true, push: push.sent, telegram });
}
