import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { signInAction } from "@/app/actions";
import { OAuthContinue } from "./OAuthContinue";
import { SignInNotice } from "./SignInNotice";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass } from "@/app/_ui/ui";
import { AuthLink, NextField } from "../NextField";

export const metadata: Metadata = { title: "Sign in" };

export default function SignIn() {
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">Sign in</h1>
      <ActionForm action={signInAction}>
        <Suspense>
          <SignInNotice />
          <OAuthContinue />
          <NextField />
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
        <Link href="/forgot-password" className="font-semibold text-accent underline underline-offset-4">
          Forgot password?
        </Link>
      </p>
      <p className="text-sm text-ink-2">
        New here?{" "}
        <Suspense>
          <AuthLink href="/sign-up">Create an account</AuthLink>
        </Suspense>
      </p>
    </>
  );
}
