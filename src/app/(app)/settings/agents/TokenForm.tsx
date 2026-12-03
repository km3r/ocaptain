"use client";
import { startTransition, useActionState, useEffect, useRef } from "react";
import { createAgentTokenAction } from "@/app/agent-actions";
import { CopyText } from "@/app/_ui/CopyText";
import { Message, SubmitButton } from "@/app/_ui/forms";
import { btn, Field, inputClass } from "@/app/_ui/ui";
import { DEFAULT_AGENT_SCOPES, SCOPES } from "@/core/commands/core";
import { SCOPE_LABELS } from "@/lib/auth-config";

/** New personal access token: shows the token once, with a ready-made Claude Code command. */
export function TokenForm({ mcpUrl }: { mcpUrl: string }) {
  const [state, action, pending] = useActionState(createAgentTokenAction, null);
  const ref = useRef<HTMLFormElement>(null);
  const secret = state?.secret;
  useEffect(() => {
    if (secret) ref.current?.reset();
  }, [secret]);
  return (
    <div className="flex flex-col gap-3">
      <form
        ref={ref}
        action={action}
        onSubmit={(e) => {
          e.preventDefault();
          const fd = new FormData(e.currentTarget);
          startTransition(() => action(fd));
        }}
        className="flex flex-col gap-3"
      >
        <Field label="Name" hint="Shows in the activity log, as “you via <name>”.">
          <input name="name" required maxLength={60} placeholder="Claude Code" className={inputClass} />
        </Field>
        <fieldset className="flex flex-col gap-1.5">
          <legend className="mb-1.5 text-sm font-semibold text-ink-2">It can</legend>
          {SCOPES.map((sc) => (
            <label key={sc} className="flex min-h-11 cursor-pointer items-center gap-2 text-sm">
              <input
                type="checkbox"
                name="scopes"
                value={sc}
                defaultChecked={sc === "read" || DEFAULT_AGENT_SCOPES.includes(sc)}
                className="accent-accent"
              />
              <span className="font-semibold">{SCOPE_LABELS[sc].label}</span>
              <span className="text-muted">{sc}</span>
            </label>
          ))}
        </fieldset>
        <SubmitButton className={btn.secondary} pendingLabel="Creating…">
          Create token
        </SubmitButton>
        {!pending && <Message state={state} />}
      </form>
      {secret && (
        <div className="flex flex-col gap-3 rounded-xl border border-accent bg-accent-tint p-3">
          <CopyText text={secret} label="New token" copyLabel="Copy token" />
          <p className="text-sm font-semibold">Claude Code:</p>
          <CopyText
            text={`claude mcp add --transport http ocaptain ${mcpUrl} --header "Authorization: Bearer ${secret}"`}
            label="Claude Code command"
            copyLabel="Copy command"
          />
        </div>
      )}
    </div>
  );
}
