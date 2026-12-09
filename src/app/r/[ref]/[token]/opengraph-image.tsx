import { linkImage } from "../../linkImage";

export const alt = "RSVP for the game";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The chat preview of a link with a readable name, /r/<slug>/<token> (ADR 0018). */
export default async function Image({ params }: { params: Promise<{ ref: string; token: string }> }) {
  return linkImage((await params).token);
}
