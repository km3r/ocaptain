/**
 * Copy text for pasting into a chat. Returns false when the clipboard refuses
 * (an old browser, an insecure origin, a denied permission), so the caller can
 * fall back to selecting the text with "press and hold to copy".
 */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

/** The phone's share sheet, where there is one (most phones; not most desktops). */
export const canShare = (): boolean => typeof navigator !== "undefined" && typeof navigator.share === "function";

/**
 * What to hand the share sheet: the text, with `url` (an RSVP link) passed as the link rather than
 * inside the text, so the chat app builds its preview card from it and doesn't paste it twice.
 */
export function sharePayload(text: string, url?: string | null, title?: string): ShareData {
  const body =
    url && text.includes(url)
      ? text
          .split("\n")
          .filter((line) => !line.includes(url))
          .join("\n")
          .trim()
      : text;
  return { ...(body ? { text: body } : {}), ...(url ? { url } : {}), ...(title ? { title } : {}) };
}

/** Opens the share sheet. False if it isn't there or failed; a cancel counts as done. */
export async function shareText(text: string, { url, title }: { url?: string | null; title?: string } = {}) {
  if (!canShare()) return false;
  try {
    await navigator.share(sharePayload(text, url, title));
    return true;
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError";
  }
}
