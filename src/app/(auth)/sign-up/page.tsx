import type { Metadata } from "next";
import { Suspense } from "react";
import { signUpAction } from "@/app/actions";
import { ActionForm, SubmitButton } from "@/app/_ui/forms";
import { Field, inputClass } from "@/app/_ui/ui";
import { MIN_PASSWORD_LENGTH } from "@/lib/auth-config";
import { AuthLink, NextField } from "../NextField";

export const metadata: Metadata = { title: "Create account" };

export default function SignUp() {
  return (
    <>
      <div className="flex flex-col gap-2">
        <h1 className="font-display text-[34px] leading-tight font-bold">Create an account</h1>
        <p className="text-sm text-ink-2">
          Captains need one. Players can make one to keep their games handy, but don&apos;t have to.
        </p>
      </div>
      <ActionForm action={signUpAction}>
        <Suspense>
          <NextField />
        </Suspense>
        <Field label="Your name">
          <input name="name" autoComplete="name" required className={inputClass} />
        </Field>
        <Field label="Email">
          <input name="email" type="email" autoComplete="email" required className={inputClass} />
        </Field>
        <Field label="Password" hint={`At least ${MIN_PASSWORD_LENGTH} characters.`}>
          <input
            name="password"
            type="password"
            autoComplete="new-password"
            minLength={MIN_PASSWORD_LENGTH}
            required
            className={inputClass}
          />
        </Field>
        <SubmitButton pendingLabel="Creating…">Create account</SubmitButton>
      </ActionForm>
      <p className="text-sm text-ink-2">
        Already have one?{" "}
        <Suspense>
          <AuthLink href="/sign-in">Sign in</AuthLink>
        </Suspense>
      </p>
    </>
  );
}
