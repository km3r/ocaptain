"use client";
import { useState } from "react";
import { btn } from "./ui";

/** Paste-ready text with a Copy button, and the chat link to paste it into. ocaptain never sends it. */
export function CopyText({ text, chat }: { text: string; chat: { url: string; label: string } | null }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="flex flex-col gap-3">
      <textarea
        readOnly
        value={text}
        rows={Math.min(8, text.split("\n").length + 1)}
        aria-label="Update text"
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
          {copied ? "Copied" : "Copy update"}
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
