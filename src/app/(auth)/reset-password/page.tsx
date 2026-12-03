import type { Metadata } from "next";
import { Suspense } from "react";
import { ResetForm } from "./ResetForm";

export const metadata: Metadata = { title: "New password", referrer: "no-referrer" };

export default function ResetPassword() {
  return (
    <>
      <h1 className="font-display text-[34px] leading-tight font-bold">New password</h1>
      <Suspense>
        <ResetForm />
      </Suspense>
    </>
  );
}
