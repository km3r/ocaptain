"use client";
import { useRef, useState, useSyncExternalStore } from "react";
import { canShare, copyText, shareText } from "./copy";
import { btn } from "./ui";

const noSubscribe = () => () => {};

/**
 * Paste-ready text with a Copy button, and optionally the chat link to paste it into. ocaptain never sends it.
 * On a phone it also offers the share sheet (straight into WhatsApp or Messages). If the clipboard refuses,
 * the text is selected and the button says to press and hold.
 */
export function CopyText({
  text,
  chat = null,
  label = "Update text",
  copyLabel = "Copy update",
  rows,
  shareUrl = null,
}: {
  text: string;
  chat?: { url: string; label: string } | null;
  label?: string;
  copyLabel?: string;
  /** The link to share as a link (an RSVP link in the text), so the chat shows its preview card. */
  shareUrl?: string | null;
  /** Visible lines; defaults to the text's own line count. */
  rows?: number;
}) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  // False on the server and in the first render: only the device knows whether it has a share sheet.
  const share = useSyncExternalStore(noSubscribe, canShare, () => false);
  const area = useRef<HTMLTextAreaElement>(null);
  return (
    <div className="flex flex-col gap-3">
      <textarea
        ref={area}
        readOnly
        value={text}
        rows={rows ?? Math.min(8, text.split("\n").length + 1)}
        aria-label={label}
        className="w-full resize-none rounded-xl border border-line-strong bg-ground p-3 font-mono text-[13px] leading-relaxed"
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn.primary}
          onClick={async () => {
            if (await copyText(text)) {
              setState("copied");
              setTimeout(() => setState("idle"), 2000);
            } else {
              area.current?.focus();
              area.current?.select();
              setState("manual");
            }
          }}
        >
          {state === "copied" ? "Copied" : copyLabel}
        </button>
        {share && (
          <button type="button" className={btn.secondary} onClick={() => void shareText(text, { url: shareUrl })}>
            Share…
          </button>
        )}
        {chat && (
          <a href={chat.url} target="_blank" rel="noreferrer" className={btn.secondary}>
            Open {chat.label}
          </a>
        )}
      </div>
      {state === "manual" && (
        <p className="text-[13px] text-ink-2">Couldn’t copy here. The text is selected: press and hold it to copy.</p>
      )}
      <p aria-live="polite" className="sr-only">
        {state === "copied" ? "Copied to clipboard" : ""}
      </p>
    </div>
  );
}

/** A payment handle as a real button: tap to copy it ("Copied"), for pasting into Venmo or similar. */
export function CopyHandle({ handle }: { handle: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      aria-label={`Copy ${handle}`}
      className="inline-flex min-h-11 shrink-0 flex-col items-center justify-center rounded-xl bg-ink px-3.5 text-sm font-bold text-white"
      onClick={async () => {
        if (await copyText(handle)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      }}
    >
      <span>{copied ? "Copied" : handle}</span>
      {!copied && <span className="text-[11px] font-semibold text-white/80">Tap to copy</span>}
    </button>
  );
}

/**
 * One tap to the share sheet with a ready-made update (Home's event cards, ideation review Q2). Where there's
 * no share sheet (most desktops) it copies the text instead.
 */
export function ShareButton({
  text,
  url = null,
  about,
  className,
}: {
  text: string;
  url?: string | null;
  /** What the update is about, e.g. "Saturday 4s": the accessible name is the button's words plus this. */
  about: string;
  className?: string;
}) {
  const [copied, setCopied] = useState(false);
  const share = useSyncExternalStore(noSubscribe, canShare, () => false);
  const words = copied ? "Copied" : share ? "Share" : "Copy update";
  return (
    <button
      type="button"
      // Starts with the words on the button (WCAG 2.5.3), so "tap Copy update" works by voice too.
      aria-label={share && !copied ? `Share ${about}` : `${words} for ${about}`}
      className={className}
      onClick={async () => {
        if (share) {
          await shareText(text, { url });
          return;
        }
        if (await copyText(text)) {
          setCopied(true);
          setTimeout(() => setCopied(false), 2000);
        }
      }}
    >
      {words}
    </button>
  );
}

/** The three versions of an event's message, all from draft_chat_update. */
export interface ShareMessages {
  /** Game details, naming who hasn't answered (nudge on). */
  withNames: string;
  /** Game details, no names (nudge: false; ideation review Q7: some groups find naming pushy). */
  withoutNames: string;
  /** One short line and the link (details: false). */
  short: string;
}

/**
 * The share part of a link card (ADR 0018, complexity review 3.2): the link, and Copy / Share / Open GroupMe.
 * With `messages` (an event), what's copied is a message ending in the link: "Include game details" picks the
 * full update or one short line, and, when it's on, "Name who hasn't answered" picks which full one.
 */
export function ShareLink({
  url,
  label,
  messages = null,
  chat = null,
}: {
  url: string;
  /** Accessible name of the link box, e.g. "RSVP link for Saturday 4s". */
  label: string;
  messages?: ShareMessages | null;
  chat?: { url: string; label: string } | null;
}) {
  const [details, setDetails] = useState(true);
  const [names, setNames] = useState(true);
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const share = useSyncExternalStore(noSubscribe, canShare, () => false);
  const area = useRef<HTMLTextAreaElement>(null);
  const link = useRef<HTMLInputElement>(null);
  const text = messages ? (details ? (names ? messages.withNames : messages.withoutNames) : messages.short) : url;
  const box = messages ? area : link;
  return (
    <div className="flex flex-col gap-3">
      <input
        ref={link}
        readOnly
        value={url}
        aria-label={label}
        className="min-h-11 w-full truncate rounded-xl border border-line-strong bg-ground px-3 font-mono text-[13px]"
        onFocus={(e) => e.currentTarget.select()}
      />
      {messages && (
        <>
          <div className="flex flex-col">
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={details}
                onChange={(e) => setDetails(e.target.checked)}
                className="h-5 w-5 accent-accent"
              />
              Include game details
            </label>
            {details && messages.withNames !== messages.withoutNames && (
              <label className="ml-7 flex min-h-11 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={names}
                  onChange={(e) => setNames(e.target.checked)}
                  className="h-5 w-5 accent-accent"
                />
                Name who hasn’t answered
              </label>
            )}
          </div>
          <textarea
            ref={area}
            readOnly
            value={text}
            rows={Math.min(8, Math.max(4, text.split("\n").length + 1))}
            aria-label="Message for the chat"
            className="w-full resize-none rounded-xl border border-line-strong bg-ground p-3 font-mono text-[13px] leading-relaxed"
            onFocus={(e) => e.currentTarget.select()}
          />
        </>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn.primary}
          onClick={async () => {
            if (await copyText(text)) {
              setState("copied");
              setTimeout(() => setState("idle"), 2000);
            } else {
              box.current?.focus();
              box.current?.select();
              setState("manual");
            }
          }}
        >
          {state === "copied" ? "Copied" : "Copy"}
        </button>
        {share && (
          <button type="button" className={btn.secondary} onClick={() => void shareText(text, { url })}>
            Share
          </button>
        )}
        {chat && (
          <a href={chat.url} target="_blank" rel="noreferrer" className={btn.secondary}>
            Open {chat.label}
          </a>
        )}
      </div>
      {state === "manual" && (
        <p className="text-[13px] text-ink-2">Couldn’t copy here. The text is selected: press and hold it to copy.</p>
      )}
      <p aria-live="polite" className="sr-only">
        {state === "copied" ? "Copied to clipboard" : ""}
      </p>
    </div>
  );
}
