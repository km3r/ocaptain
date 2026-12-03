import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { signInAction } from "@/app/actions";
import { OAuthContinue } from "./OAuthContinue";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass } from "@/app/_ui/ui";

export const metadata: Metadata = { title: "Sign in" };

export default function SignIn() {
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Sign in</h1>
      <ActionForm action={signInAction}>
        <Suspense>
          <OAuthContinue />
        </Suspense>
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <Field label="Password">
          <input name="password" type="password" autoComplete="current-password" required className={inputClass} />
        </Field>
        <SubmitButton pendingLabel="Signing in…">Sign in</SubmitButton>
      </ActionForm>
      <p className="text-sm text-ink-2">
        New organizer?{" "}
        <Link href="/sign-up" className="font-semibold text-accent underline underline-offset-4">
          Create an account
        </Link>
      </p>
    </>
  );
}
