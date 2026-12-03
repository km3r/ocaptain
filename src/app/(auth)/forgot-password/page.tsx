import type { Metadata } from "next";
import Link from "next/link";
import { forgotPasswordAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass } from "@/app/_ui/ui";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPassword() {
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Forgot password</h1>
      <p className="text-sm text-ink-2">We’ll email you a link to set a new one.</p>
      <ActionForm action={forgotPasswordAction}>
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <SubmitButton pendingLabel="Sending…">Send reset link</SubmitButton>
      </ActionForm>
      <p className="text-sm text-ink-2">
        <Link href="/sign-in" className="font-semibold text-accent underline underline-offset-4">
          Back to sign in
        </Link>
      </p>
    </>
  );
}
