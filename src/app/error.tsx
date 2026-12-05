"use client";
import { ErrorScreen } from "@/app/_ui/ErrorScreen";

/** Outside the app shell: player links, shared RSVP links, sign-in, /me. No "back" that would need a login. */
export default function RootError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} back={null} />;
}
