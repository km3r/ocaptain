/**
 * The home-screen icon of an installed player link (ADR 0015): the crew's
 * emoji on its colour, so "My games" looks like the crew's. A link that
 * doesn't work, or too many requests, gets the plain app mark.
 */
import { ImageResponse } from "next/og";
import { CoverMark, Mark } from "@/app/_ui/brand";
import { crewLookOf } from "@/core/account";
import { db } from "@/db/client";
import { playerSession } from "@/lib/player";
import { clientIp, overLimit } from "@/lib/rate-limit";

const SIZES = { "192": 192, "512": 512, maskable: 512, apple: 180 } as const;
type Id = keyof typeof SIZES;
const isId = (v: string): v is Id => v in SIZES;

export async function GET(_req: Request, { params }: RouteContext<"/p/[token]/icon/[size]">) {
  const { token, size: id } = await params;
  if (!isId(id)) return new Response("Not found", { status: 404 });
  const size = SIZES[id];
  // Maskable icons get cropped to a circle or squircle; Apple rounds the corners itself.
  const padding = id === "maskable" ? size * 0.12 : id === "apple" ? size * 0.08 : 0;

  const limited = await overLimit(["playerIp", await clientIp()]);
  const session = limited ? null : await playerSession(token);
  const look = session ? await crewLookOf(db(), session.person.crewId) : null;

  return new ImageResponse(
    look ? (
      <CoverMark emoji={look.emoji} color={look.color} size={size} padding={padding} />
    ) : (
      <Mark size={size} padding={padding} />
    ),
    {
      width: size,
      height: size,
      // Personal (the token is in the URL): the device may keep it, shared caches may not.
      headers: { "Cache-Control": "private, max-age=86400" },
    },
  );
}
