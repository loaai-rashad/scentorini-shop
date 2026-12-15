// Admin → Notifications: install the admin as an app and turn on new-order alerts
// for this phone/tablet/computer. Devices are stored in Firestore "adminDevices"
// ({ subscription, name, ua, createdAt }); /api/notify-order pushes to all of them.

import React, { useEffect, useState } from "react";
import { collection, deleteDoc, doc, onSnapshot, serverTimestamp, setDoc } from "firebase/firestore";
import { db } from "../../firebase";
import { Bell, BellOff, Download, Share, Smartphone, Trash2 } from "lucide-react";
import { toast, confirmDialog } from "./ui/notify";

const VAPID_PUBLIC_KEY = "BDdOLBUYawyakKJ0zot22SZ3k8BJ4_pnBw6AGYmvwI5nL0t0ohAmisweVChWVavecwlEFIUw-md-wR5pJKArs2Q";
const DEVICES = "adminDevices";

const ua = typeof navigator !== "undefined" ? navigator.userAgent : "";
const isIOS = /iPad|iPhone|iPod/.test(ua) || (/Macintosh/.test(ua) && typeof document !== "undefined" && "ontouchend" in document);
const isStandalone = () =>
  typeof window !== "undefined" && (window.matchMedia?.("(display-mode: standalone)").matches || window.navigator.standalone === true);
const pushSupported = () => typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

function guessName() {
  if (/iPad/.test(ua) || (isIOS && !/iPhone/.test(ua))) return "iPad";
  if (/iPhone/.test(ua)) return "iPhone";
  if (/Android/.test(ua)) return /Mobile/.test(ua) ? "Android phone" : "Android tablet";
  if (/Windows/.test(ua)) return "Windows computer";
  if (/Macintosh/.test(ua)) return "Mac";
  return "This device";
}

function keyBytes(b64) {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

async function idFor(endpoint) {
  const h = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(endpoint));
  return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, "0")).join("").slice(0, 40);
}

async function registration() {
  await navigator.serviceWorker.register("/admin-sw.js", { scope: "/admin" });
  return navigator.serviceWorker.ready;
}

export default function AdminNotifications() {
  const [devices, setDevices] = useState([]);
  const [myId, setMyId] = useState(null);
  const [permission, setPermission] = useState(() => (typeof Notification !== "undefined" ? Notification.permission : "unsupported"));
  const [busy, setBusy] = useState(false);
  const [name, setName] = useState(guessName);
  const [installPrompt, setInstallPrompt] = useState(null);
  const [errorText, setErrorText] = useState("");
  const standalone = isStandalone();

  useEffect(
    () =>
      onSnapshot(
        collection(db, DEVICES),
        (snap) => setDevices(snap.docs.map((d) => ({ id: d.id, ...d.data() })).sort((a, b) => (b.createdAt?.seconds || 0) - (a.createdAt?.seconds || 0))),
        () => setDevices([])
      ),
    []
  );

  // Is this device already subscribed?
  useEffect(() => {
    if (!pushSupported()) return;
    registration()
      .then((reg) => reg.pushManager.getSubscription())
      .then(async (sub) => setMyId(sub ? await idFor(sub.endpoint) : null))
      .catch(() => {});
  }, []);

  // Android/desktop Chrome: offer a one-tap install button.
  useEffect(() => {
    const onPrompt = (e) => {
      e.preventDefault();
      setInstallPrompt(e);
    };
    window.addEventListener("beforeinstallprompt", onPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);

  const enabledHere = !!myId && devices.some((d) => d.id === myId);

  const enable = async () => {
    setBusy(true);
    setErrorText("");
    let step = "permission";
    try {
      const perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") {
        setErrorText(
          perm === "denied"
            ? "Notifications are blocked. Allow them in the phone's settings for Scentorini (and for Chrome), then try again."
            : "The permission popup was closed. Tap the button again and choose Allow."
        );
        return;
      }
      step = "service worker";
      const reg = await registration();
      step = "subscribe";
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const opts = { userVisibleOnly: true, applicationServerKey: keyBytes(VAPID_PUBLIC_KEY) };
        try {
          sub = await reg.pushManager.subscribe(opts);
        } catch (first) {
          // A stale/half-finished registration can block a new one: clear it and retry once.
          console.warn("subscribe failed, retrying", first);
          const old = await reg.pushManager.getSubscription();
          if (old) await old.unsubscribe().catch(() => {});
          await new Promise((r) => setTimeout(r, 800));
          sub = await reg.pushManager.subscribe(opts);
        }
      }
      step = "save";
      const id = await idFor(sub.endpoint);
      await setDoc(doc(db, DEVICES, id), {
        subscription: JSON.parse(JSON.stringify(sub)),
        name: name.trim() || guessName(),
        ua: ua.slice(0, 200),
        createdAt: serverTimestamp(),
      });
      setMyId(id);
      toast.success("Notifications are on for this device.");
      sendTest(id);
    } catch (e) {
      console.error(e);
      setErrorText(`Couldn't turn on alerts (step: ${step}). ${e?.name || "Error"}: ${e?.message || e}`);
      toast.error("Couldn't turn on notifications on this device.");
    } finally {
      setBusy(false);
    }
  };

  const disable = async () => {
    setBusy(true);
    try {
      const reg = await registration();
      const sub = await reg.pushManager.getSubscription();
      if (sub) await sub.unsubscribe();
      if (myId) await deleteDoc(doc(db, DEVICES, myId));
      setMyId(null);
      toast.success("Notifications are off for this device.");
    } catch (e) {
      console.error(e);
      toast.error("Couldn't turn notifications off.");
    } finally {
      setBusy(false);
    }
  };

  const sendTest = async (id) => {
    try {
      const r = await fetch("/api/notify-order", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ test: true, deviceId: id }),
      }).then((x) => x.json());
      if (r.sent) toast.success("Test notification sent.");
      else toast.error(r.error === "VAPID_PRIVATE_KEY not set" ? "Push isn't set up on the server yet (VAPID_PRIVATE_KEY missing in Vercel)." : "The test notification didn't send.");
    } catch {
      toast.error("The test notification didn't send.");
    }
  };

  const removeDevice = async (d) => {
    if (!(await confirmDialog(`Stop sending order alerts to "${d.name}"?`))) return;
    await deleteDoc(doc(db, DEVICES, d.id));
  };

  return (
    <div className="space-y-6 font-archivo max-w-3xl">
      {/* Install */}
      <div className="p-4 md:p-6 bg-white rounded-xl shadow-sm border border-gray-100">
        <h3 className="text-lg font-black uppercase text-[#1C3C85] flex items-center gap-2">
          <Smartphone className="w-5 h-5" /> Admin app
        </h3>
        {standalone ? (
          <p className="text-sm text-green-700 font-bold mt-2">✓ You're using the installed app.</p>
        ) : (
          <div className="text-sm text-gray-600 mt-2 space-y-2">
            <p>Install the dashboard on your phone or tablet so it opens like an app, with its own icon.</p>
            {installPrompt ? (
              <button
                type="button"
                onClick={async () => {
                  installPrompt.prompt();
                  await installPrompt.userChoice.catch(() => null);
                  setInstallPrompt(null);
                }}
                className="inline-flex items-center gap-2 px-4 py-2.5 rounded-full text-xs font-black uppercase tracking-wider text-white bg-[#1C3C85]"
              >
                <Download className="w-4 h-4" /> Install app
              </button>
            ) : isIOS ? (
              <ol className="list-decimal pl-5 space-y-1">
                <li>Open this page in <b>Safari</b>.</li>
                <li>
                  Tap <Share className="inline w-4 h-4 -mt-1" /> <b>Share</b>, then <b>Add to Home Screen</b>.
                </li>
                <li>Open <b>Scentorini</b> from your home screen and log in.</li>
              </ol>
            ) : (
              <p>
                In Chrome: tap the <b>⋮</b> menu → <b>Install app</b> (or <b>Add to Home screen</b>).
              </p>
            )}
          </div>
        )}
      </div>

      {/* This device */}
      <div className="p-4 md:p-6 bg-white rounded-xl shadow-sm border border-gray-100 space-y-3">
        <h3 className="text-lg font-black uppercase text-[#1C3C85] flex items-center gap-2">
          <Bell className="w-5 h-5" /> New-order alerts on this device
        </h3>
        {!pushSupported() ? (
          isIOS && !standalone ? (
            <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
              On iPhone and iPad, alerts work only in the installed app. Install it first (steps above), open it from the home screen, then come back here.
            </p>
          ) : (
            <p className="text-sm text-gray-500">This browser doesn't support notifications. Try Chrome on Android, or the installed app on iPhone (iOS 16.4 or newer).</p>
          )
        ) : enabledHere ? (
          <div className="flex flex-wrap items-center gap-3">
            <span className="text-sm font-bold text-green-700">✓ On for this device</span>
            <button type="button" onClick={() => sendTest(myId)} className="px-4 py-2 rounded-full text-xs font-bold uppercase border border-gray-200 text-gray-600 hover:border-gray-400">
              Send test
            </button>
            <button type="button" disabled={busy} onClick={disable} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-full text-xs font-bold uppercase text-red-600 border border-red-200 hover:bg-red-50">
              <BellOff className="w-4 h-4" /> Turn off
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {errorText && <p className="text-sm text-red-600 bg-red-50 border border-red-200 rounded-lg p-3 break-words">{errorText}</p>}
            {!errorText && permission === "denied" && (
              <p className="text-sm text-red-600">Notifications are blocked for this site. Allow them in the phone's settings, then try again.</p>
            )}
            <label className="block">
              <span className="block text-[10px] font-bold text-gray-400 uppercase mb-1">Name this device</span>
              <input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Ahmed's iPhone" className="w-full max-w-sm p-3 border rounded-xl text-sm bg-gray-50" />
            </label>
            <button
              type="button"
              disabled={busy}
              onClick={enable}
              className="inline-flex items-center gap-2 px-5 py-3 rounded-full text-xs font-black uppercase tracking-wider text-white bg-[#1C3C85] disabled:opacity-50"
            >
              <Bell className="w-4 h-4" /> {busy ? "Turning on…" : "Turn on alerts"}
            </button>
          </div>
        )}
      </div>

      {/* All devices */}
      <div className="p-4 md:p-6 bg-white rounded-xl shadow-sm border border-gray-100">
        <h3 className="text-sm font-black uppercase text-gray-500 mb-3">Devices getting alerts ({devices.length})</h3>
        {devices.length ? (
          <ul className="divide-y">
            {devices.map((d) => (
              <li key={d.id} className="py-2.5 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <p className="font-bold text-gray-800 text-sm break-words">
                    {d.name || "Device"} {d.id === myId && <span className="text-[10px] font-black uppercase text-green-600 ml-1">this device</span>}
                  </p>
                  <p className="text-xs text-gray-400">Added {d.createdAt?.seconds ? new Date(d.createdAt.seconds * 1000).toLocaleDateString("en-GB") : "just now"}</p>
                </div>
                <button type="button" onClick={() => removeDevice(d)} title="Remove" className="p-2 rounded-full text-gray-400 hover:text-red-600 hover:bg-red-50">
                  <Trash2 className="w-4 h-4" />
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-gray-400">No devices yet.</p>
        )}
      </div>
    </div>
  );
}
