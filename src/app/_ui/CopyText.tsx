"use client";
import { useState } from "react";
import { btn } from "./ui";

/** Paste-ready text with a Copy button, and optionally the chat link to paste it into. ocaptain never sends it. */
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
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <textarea
        readOnly
        value={text}
        rows={rows ?? Math.min(8, text.split("\n").length + 1)}
        aria-label={label}
        className="w-full resize-none rounded-xl border border-line bg-ground p-3 font-mono text-[13px] leading-relaxed"
        onFocus={(e) => e.currentTarget.select()}
      />
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          className={btn.primary}
          onClick={async () => {
            await navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
          }}
        >
          {copied ? "Copied" : copyLabel}
        </button>
        {chat && (
          <a href={chat.url} target="_blank" rel="noreferrer" className={btn.secondary}>
            Open {chat.label}
          </a>
        )}
      </div>
      <p aria-live="polite" className="sr-only">
        {copied ? "Copied to clipboard" : ""}
      </p>
    </div>
  );
}
