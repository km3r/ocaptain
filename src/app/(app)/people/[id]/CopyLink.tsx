"use client";
import { useRef, useState } from "react";
import { copyText } from "@/app/_ui/copy";
import { btn } from "@/app/_ui/ui";

/** A link on one line with a Copy button beside it. If the clipboard refuses, the link is selected instead. */
export function CopyLink({ url, label }: { url: string; label: string }) {
  const [state, setState] = useState<"idle" | "copied" | "manual">("idle");
  const input = useRef<HTMLInputElement>(null);
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <input
          ref={input}
          readOnly
          value={url}
          aria-label={label}
          className="h-11 min-w-0 flex-1 rounded-xl border border-line-strong bg-ground px-3 font-mono text-[13px]"
          onFocus={(e) => e.currentTarget.select()}
        />
        <button
          type="button"
          className={btn.primary}
          onClick={async () => {
            if (await copyText(url)) {
              setState("copied");
              setTimeout(() => setState("idle"), 2000);
            } else {
              input.current?.focus();
              input.current?.select();
              setState("manual");
            }
          }}
        >
          {state === "copied" ? "Copied" : "Copy"}
        </button>
      </div>
      {state === "manual" && (
        <p className="text-[13px] text-ink-2">Couldn’t copy here. The link is selected: press and hold it to copy.</p>
      )}
      <p aria-live="polite" className="sr-only">
        {state === "copied" ? "Copied to clipboard" : ""}
      </p>
    </div>
  );
}
