"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { resetPasswordAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass } from "@/app/_ui/ui";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";

/** The emailed link lands here with ?token=… (or ?error=INVALID_TOKEN once it's used or expired). */
export function ResetForm() {
  const params = useSearchParams();
  const token = params.get("token");
  if (!token || params.has("error"))
    return (
      <p className="text-sm text-ink-2">
        That reset link has expired or was already used.{" "}
        <Link href="/forgot-password" className="font-semibold text-accent underline underline-offset-4">
          Send a new one
        </Link>
      </p>
    );
  return (
    <ActionForm action={resetPasswordAction}>
      <input type="hidden" name="token" value={token} />
      <Field label="New password" hint={`At least ${MIN_PASSWORD_LENGTH} characters. Other devices get signed out.`}>
        <input
          name="password"
          type="password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD_LENGTH}
          required
          className={inputClass}
        />
      </Field>
      <SubmitButton pendingLabel="Saving…">Set new password</SubmitButton>
    </ActionForm>
  );
}
