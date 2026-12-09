import type { Metadata } from "next";
import { linkMetadata, SharedRsvpPage } from "../../LinkPage";

/** A shared RSVP link with a readable name: /r/coed-6s-winter/<token> (ADR 0018). Only the token counts. */
export async function generateMetadata({ params }: PageProps<"/r/[ref]/[token]">): Promise<Metadata> {
  return linkMetadata((await params).token);
}

export default function NamedRsvpLinkPage({ params }: PageProps<"/r/[ref]/[token]">) {
  return <SharedRsvpPage token={params.then((p) => p.token)} />;
}
