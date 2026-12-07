"use client";
/**
 * Opt-in push notifications on this device (ADR 0016), on a player link or My games. The browser asks for
 * permission; ocaptain stores this browser's subscription for this person and sends only the kinds the crew
 * allows. On an iPhone, web push needs the page added to the Home Screen first (iOS 16.4+).
 */
import { useEffect, useState, useSyncExternalStore } from "react";
import type { FormState } from "@/lib/forms";
import { btn } from "./ui";

type Action = (prev: FormState, fd: FormData) => Promise<FormState>;
type Status = "checking" | "off" | "on" | "blocked" | "working";

const noSubscribe = () => () => {};
const supported = () =>
  typeof window !== "undefined" && "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const iosNotInstalled = () =>
  typeof window !== "undefined" &&
  /iPhone|iPad|iPod/.test(navigator.userAgent) &&
  !window.matchMedia("(display-mode: standalone)").matches;

function keyBytes(key: string): Uint8Array<ArrayBuffer> {
  const b64 = key
    .replace(/-/g, "+")
    .replace(/_/g, "/")
    .padEnd(Math.ceil(key.length / 4) * 4, "=");
  const raw = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

async function registration(): Promise<ServiceWorkerRegistration> {
  return (
    (await navigator.serviceWorker.getRegistration("/")) ?? navigator.serviceWorker.register("/sw.js", { scope: "/" })
  );
}

export function PushToggle({
  vapidPublicKey,
  kinds,
  action,
  hidden,
  who = "Your crew sends",
}: {
  vapidPublicKey: string;
  /** What the crew sends, in words. */
  kinds: string[];
  /** Whose notifications: "Your crew sends", or "Your crews send" on My games. */
  who?: string;
  action: Action;
  hidden: Record<string, string>;
}) {
  const can = useSyncExternalStore(noSubscribe, supported, () => false);
  const needsInstall = useSyncExternalStore(noSubscribe, iosNotInstalled, () => false);
  const [status, setStatus] = useState<Status>("checking");
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!supported()) return;
    let live = true;
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (!live) return;
      setStatus(Notification.permission === "denied" ? "blocked" : sub ? "on" : "off");
    })();
    return () => {
      live = false;
    };
  }, []);

  const send = async (op: "on" | "off", sub: PushSubscription) => {
    const json = sub.toJSON();
    const fd = new FormData();
    for (const [k, v] of Object.entries(hidden)) fd.set(k, v);
    fd.set("op", op);
    fd.set("endpoint", sub.endpoint);
    fd.set("p256dh", json.keys?.p256dh ?? "");
    fd.set("auth", json.keys?.auth ?? "");
    return action(null, fd);
  };

  const turnOn = async () => {
    setStatus("working");
    setMessage(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        setStatus(Notification.permission === "denied" ? "blocked" : "off");
        return;
      }
      const reg = await registration();
      await navigator.serviceWorker.ready;
      const sub =
        (await reg.pushManager.getSubscription()) ??
        (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidPublicKey) }));
      const r = await send("on", sub);
      if (r?.error) {
        await sub.unsubscribe();
        setMessage(r.error);
        setStatus("off");
      } else setStatus("on");
    } catch {
      setMessage("This browser couldn’t turn notifications on. Try again, or use another browser.");
      setStatus("off");
    }
  };

  const turnOff = async () => {
    setStatus("working");
    const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
    if (sub) {
      await send("off", sub);
      await sub.unsubscribe();
    }
    setStatus("off");
  };

  return (
    <section aria-labelledby="push" className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4">
      <h2 id="push" className="font-display text-lg font-bold">
        Notifications
      </h2>
      <p className="text-sm text-ink-2">
        Optional, on this device only. {who}: {kinds.join("; ")}. Nothing else, and never to anyone else.
      </p>
      {!can ? (
        <p className="text-sm text-ink-2">
          {needsInstall
            ? "On iPhone: tap Share, then “Add to Home Screen”, open ocaptain from there, and turn them on."
            : "This browser can’t show notifications."}
        </p>
      ) : status === "blocked" ? (
        <p className="text-sm text-warn-ink">
          Notifications are blocked for this site. Allow them in your browser’s settings.
        </p>
      ) : (
        <div className="flex items-center gap-3">
          {status === "on" ? (
            <>
              <span className="text-sm font-semibold text-accent-ink">On for this device</span>
              <button type="button" className={btn.secondary} onClick={() => void turnOff()}>
                Turn off
              </button>
            </>
          ) : (
            <button
              type="button"
              className={btn.primary}
              disabled={status === "checking" || status === "working"}
              onClick={() => void turnOn()}
            >
              {status === "working" ? "Turning on…" : "Turn on notifications"}
            </button>
          )}
        </div>
      )}
      {message && (
        <p role="status" className="text-sm text-warn-ink">
          {message}
        </p>
      )}
    </section>
  );
}
