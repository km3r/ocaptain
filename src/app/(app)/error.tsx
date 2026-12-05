"use client";
import { ErrorScreen } from "@/app/_ui/ErrorScreen";

export default function AppError({ error, retry }: { error: unknown; retry: () => void }) {
  return <ErrorScreen error={error} retry={retry} back={{ href: "/", label: "Back to this week" }} />;
}
