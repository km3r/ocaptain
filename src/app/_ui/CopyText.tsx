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
}: {
  text: string;
  chat?: { url: string; label: string } | null;
  label?: string;
  copyLabel?: string;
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
          <button type="button" className={btn.secondary} onClick={() => void shareText(text)}>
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
