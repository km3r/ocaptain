"use client";
/**
 * Opt-in push notifications on this device (ADR 0016), on a player link or My games. The browser asks for
 * permission; ocaptain stores this browser's subscription for this person (or account) and sends only the
 * kinds the crew allows. On an iPhone, web push needs the page added to the Home Screen first (iOS 16.4+).
 *
 * `PushProvider` holds this device's state once per page, so the settings card (`PushToggle`), the offer
 * after an answer (`PushNudge`, inside `PlayerRsvp`) and a new captain's offer on Home (`PushOffer`) agree.
 * Without a provider (push not set up, a shared RSVP link) they render nothing.
 */
import { createContext, use, useEffect, useEffectEvent, useState, useSyncExternalStore, type ReactNode } from "react";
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

/** "Not now" on an offer: this device isn't asked again (the settings card stays). */
const OFFER_KEY = "ocaptain:dismissed:push-offer";
const offerListeners = new Set<() => void>();
const subscribeOffer = (fn: () => void) => {
  offerListeners.add(fn);
  return () => offerListeners.delete(fn);
};
const offerDismissed = () => {
  try {
    return window.localStorage.getItem(OFFER_KEY) === "1";
  } catch {
    return false;
  }
};
function dismissOffer() {
  try {
    window.localStorage.setItem(OFFER_KEY, "1");
  } catch {
    // Private mode or blocked storage: it just hides for this page.
  }
  offerListeners.forEach((fn) => fn());
}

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

interface Push {
  /** This browser can do web push. */
  can: boolean;
  /** An iPhone in a Safari tab: push needs the Home Screen app first. */
  needsInstall: boolean;
  status: Status;
  message: string | null;
  /** What the crew sends, in words (the settings card). */
  kinds: string[];
  who: string;
  /** The same, as one sentence for an offer ("Get a reminder the day before…"). */
  pitch: string;
  /** The offer's question. */
  offerTitle: string;
  /** `fromOffer`: say so where it was tapped. */
  turnOn: (fromOffer?: boolean) => Promise<void>;
  turnOff: () => Promise<void>;
  /** The event whose answer should show the offer (the latest In or Maybe on this page). */
  offerFor: string | null;
  answered: (eventId: string) => void;
  /** Worth offering now: off, not blocked, not put away with "Not now", and possible here (or after install). */
  offerable: boolean;
  /** Turned on from an offer, to say so where it was tapped. */
  justTurnedOn: boolean;
  /** Turn on from an offer, and the browser blocked it. */
  blockedFromOffer: boolean;
}

const PushContext = createContext<Push | null>(null);

export function PushProvider({
  vapidPublicKey,
  kinds,
  pitch,
  action,
  hidden,
  who = "Your crew sends",
  offerTitle = "Notifications for your games?",
  resync = false,
  children,
}: {
  vapidPublicKey: string;
  kinds: string[];
  pitch: string;
  /** Whose notifications: "Your crew sends", or "Your crews send" on My games. */
  who?: string;
  /** The offer's question: "Notifications for your games?" (players), "…for your crew?" (captains). */
  offerTitle?: string;
  action: Action;
  hidden: Record<string, string>;
  /**
   * Shared RSVP links: save this device's subscription again when the page opens, for whoever is picked now,
   * so a phone several people answer on follows the name in use.
   */
  resync?: boolean;
  children: ReactNode;
}) {
  const can = useSyncExternalStore(noSubscribe, supported, () => false);
  const needsInstall = useSyncExternalStore(noSubscribe, iosNotInstalled, () => false);
  const dismissed = useSyncExternalStore(subscribeOffer, offerDismissed, () => true);
  const [status, setStatus] = useState<Status>("checking");
  const [message, setMessage] = useState<string | null>(null);
  const [offerFor, setOfferFor] = useState<string | null>(null);
  const [justTurnedOn, setJustTurnedOn] = useState(false);
  const [blockedFromOffer, setBlockedFromOffer] = useState(false);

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

  const resave = useEffectEvent((sub: PushSubscription) => {
    if (resync && Notification.permission === "granted") void send("on", sub).catch(() => {});
  });

  useEffect(() => {
    if (!supported()) return;
    let live = true;
    void (async () => {
      const reg = await navigator.serviceWorker.getRegistration("/");
      const sub = await reg?.pushManager.getSubscription();
      if (!live) return;
      setStatus(Notification.permission === "denied" ? "blocked" : sub ? "on" : "off");
      if (sub) resave(sub);
    })();
    return () => {
      live = false;
    };
  }, []);

  const turnOn = async (fromOffer = false) => {
    setStatus("working");
    setMessage(null);
    try {
      if ((await Notification.requestPermission()) !== "granted") {
        const blocked = Notification.permission === "denied";
        setStatus(blocked ? "blocked" : "off");
        setBlockedFromOffer(blocked && fromOffer);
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
      } else {
        setStatus("on");
        setJustTurnedOn(fromOffer);
      }
    } catch {
      setMessage("This browser couldn’t turn notifications on. Try again, or use another browser.");
      setStatus("off");
    }
  };

  const turnOff = async () => {
    setStatus("working");
    setJustTurnedOn(false);
    const sub = await (await navigator.serviceWorker.getRegistration("/"))?.pushManager.getSubscription();
    if (sub) {
      await send("off", sub);
      await sub.unsubscribe();
    }
    setStatus("off");
  };

  const offerable = !dismissed && !!pitch && (can ? status === "off" || status === "working" : needsInstall);

  return (
    <PushContext
      value={{
        can,
        needsInstall,
        status,
        message,
        kinds,
        who,
        pitch,
        offerTitle,
        turnOn,
        turnOff,
        offerFor,
        answered: setOfferFor,
        offerable,
        justTurnedOn,
        blockedFromOffer,
      }}
    >
      {children}
    </PushContext>
  );
}

/** For `PlayerRsvp`: say an answer was saved, so its card can offer notifications. Null without a provider. */
export function usePushAnswered(): ((eventId: string) => void) | null {
  return use(PushContext)?.answered ?? null;
}

/** The settings card: on a player link and at /me. */
export function PushToggle() {
  const p = use(PushContext);
  if (!p) return null;
  const { can, needsInstall, status, message, kinds, who } = p;
  return (
    <section
      aria-labelledby="push-device"
      className="flex flex-col gap-2 rounded-2xl border border-line bg-surface p-4"
    >
      <h2 id="push-device" className="font-display text-lg font-bold">
        Notifications
      </h2>
      <p className="text-sm text-ink-2">
        Optional, on this device only. {who}: {kinds.join("; ")}. Nothing else, and never to anyone else.
      </p>
      {!can ? (
        <p className="text-sm text-ink-2">{needsInstall ? INSTALL_STEPS : "This browser can’t show notifications."}</p>
      ) : status === "blocked" ? (
        <p className="text-sm text-warn-ink">
          Notifications are blocked for this site. Allow them in your browser’s settings.
        </p>
      ) : (
        <div className="flex items-center gap-3">
          {status === "on" ? (
            <>
              <span className="text-sm font-semibold text-accent-ink">On for this device</span>
              <button type="button" className={btn.secondary} onClick={() => void p.turnOff()}>
                Turn off
              </button>
            </>
          ) : (
            <TurnOnButton p={p} />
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

const INSTALL_STEPS = "On iPhone: tap Share, then “Add to Home Screen”, open ocaptain from there, and turn them on.";

function TurnOnButton({ p, fromOffer = false }: { p: Push; fromOffer?: boolean }) {
  return (
    <button
      type="button"
      className={btn.primary}
      disabled={p.status === "checking" || p.status === "working"}
      onClick={() => void p.turnOn(fromOffer)}
    >
      {p.status === "working" ? "Turning on…" : "Turn on notifications"}
    </button>
  );
}

/** The offer itself: what the crew sends, then Turn on (or how to install, on an iPhone tab) and Not now. */
function Offer({ p }: { p: Push }) {
  if (p.justTurnedOn && p.status === "on")
    return (
      <p role="status" className="rounded-xl bg-accent-tint px-3 py-2 text-sm font-semibold text-accent-ink">
        Notifications on for this device. You can turn them off any time.
      </p>
    );
  // Tapped Turn on and the browser said no: say why once, rather than vanish.
  if (p.blockedFromOffer)
    return (
      <p role="status" className="rounded-xl border border-line px-3 py-2 text-sm text-warn-ink">
        Notifications are blocked for this site. Allow them in your browser’s settings if you change your mind.
      </p>
    );
  if (!p.offerable) return null;
  return (
    <section
      aria-label={p.offerTitle}
      className="flex flex-col gap-2 rounded-xl border border-line bg-accent-tint px-3 py-2.5 text-sm"
    >
      <p>
        <strong className="font-semibold">{p.offerTitle}</strong> {p.pitch} Only on this device, and you can turn them
        off any time.
      </p>
      {!p.can && <p className="text-ink-2">{INSTALL_STEPS}</p>}
      <div className="flex flex-wrap items-center gap-2">
        {p.can && <TurnOnButton p={p} fromOffer />}
        <button type="button" className={btn.quiet} onClick={dismissOffer}>
          {p.can ? "Not now" : "Got it"}
        </button>
      </div>
      {p.message && (
        <p role="status" className="text-warn-ink">
          {p.message}
        </p>
      )}
    </section>
  );
}

/** Under a game's In / Maybe / Can't, right after an In or Maybe: once per page, on the latest answer. */
export function PushNudge({ eventId }: { eventId: string }) {
  const p = use(PushContext);
  if (!p || p.offerFor !== eventId) return null;
  return <Offer p={p} />;
}

/** A captain who plays, on Home (a new crew's first look): the same offer, until it's on or put away. */
export function PushOffer() {
  const p = use(PushContext);
  if (!p) return null;
  return <Offer p={p} />;
}
