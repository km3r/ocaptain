/** App icons for the browser tab and the PWA manifest: /icon/192, /icon/512, /icon/maskable. */
import { ImageResponse } from "next/og";
import { Mark } from "./_ui/brand";

const SIZES = { "32": 32, "192": 192, "512": 512, maskable: 512 } as const;
type Id = keyof typeof SIZES;

export function generateImageMetadata() {
  return (Object.keys(SIZES) as Id[]).map((id) => ({
    id,
    contentType: "image/png",
    size: { width: SIZES[id], height: SIZES[id] },
  }));
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  const key = String(await id) as Id;
  const size = SIZES[key] ?? 192;
  // Maskable icons get cropped to a circle or squircle: keep the ball in the middle 80%.
  return new ImageResponse(<Mark size={size} padding={key === "maskable" ? size * 0.12 : 0} />, {
    width: size,
    height: size,
  });
}
