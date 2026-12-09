import type { Metadata } from "next";
import { linkMetadata, SharedRsvpPage } from "../LinkPage";

/** A shared RSVP link as first made: /r/<token>. Still works (ADR 0018); new links carry a slug. */
export async function generateMetadata({ params }: PageProps<"/r/[ref]">): Promise<Metadata> {
  return linkMetadata((await params).ref);
}

export default function OriginalRsvpLinkPage({ params }: PageProps<"/r/[ref]">) {
  return <SharedRsvpPage token={params.then((p) => p.ref)} />;
}
