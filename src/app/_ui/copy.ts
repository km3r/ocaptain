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

/** Opens the share sheet. False if it isn't there or failed; a cancel counts as done. */
export async function shareText(text: string, title?: string): Promise<boolean> {
  if (!canShare()) return false;
  try {
    await navigator.share({ text, ...(title ? { title } : {}) });
    return true;
  } catch (e) {
    return e instanceof DOMException && e.name === "AbortError";
  }
}
