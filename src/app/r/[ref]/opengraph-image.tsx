import { linkImage } from "../linkImage";

export const alt = "RSVP for the game";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

/** The chat preview of a link pasted as /r/<token>. */
export default async function Image({ params }: { params: Promise<{ ref: string }> }) {
  return linkImage((await params).ref);
}
