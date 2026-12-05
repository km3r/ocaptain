/**
 * The card a chat app shows for a shared RSVP link (ideation review Q1): crew, game, when, and counts.
 * Never names (chat apps cache it). A dead link gets a neutral card.
 */
import { ImageResponse } from "next/og";
import { connection } from "next/server";
import { ACCENT, INK, Mark } from "@/app/_ui/brand";
import { execute, getRsvpLinkView } from "@/core/commands";
import { DEAD_LINK_PREVIEW, linkPreview, type LinkPreview } from "@/lib/link-preview";
import { clientIp, overLimit } from "@/lib/rate-limit";
import { linkSession } from "@/lib/rsvp-link";

export const alt = "RSVP for the game";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

async function previewFor(token: string): Promise<LinkPreview> {
  if (await overLimit(["linkIp", await clientIp()])) return DEAD_LINK_PREVIEW;
  const session = await linkSession(token);
  if (!session) return DEAD_LINK_PREVIEW;
  const r = await execute(session.ctx, getRsvpLinkView, {});
  return r.ok && r.status === "done" ? linkPreview(r.result) : DEAD_LINK_PREVIEW;
}

export default async function Image({ params }: { params: Promise<{ token: string }> }) {
  await connection(); // Live counts: never prerendered or cached.
  const { token } = await params;
  const { card } = await previewFor(token);
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        background: "#F6F6F3",
        padding: 64,
        color: INK,
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div style={{ display: "flex", borderRadius: 16, overflow: "hidden" }}>
          <Mark size={64} />
        </div>
        <span style={{ fontSize: 34, fontWeight: 600, color: "#4A4F59" }}>{card.eyebrow}</span>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>
        <span style={{ fontSize: 76, fontWeight: 700, lineHeight: 1.05 }}>{card.title}</span>
        {card.when && <span style={{ fontSize: 40, color: "#4A4F59" }}>{card.when}</span>}
        {card.facts.length > 0 && (
          <span style={{ fontSize: 40, fontWeight: 600, color: "#9A3412" }}>{card.facts.join(" · ")}</span>
        )}
      </div>
      <div style={{ display: "flex" }}>
        <span
          style={{
            background: ACCENT,
            color: "#FFFFFF",
            fontSize: 36,
            fontWeight: 700,
            padding: "16px 32px",
            borderRadius: 20,
          }}
        >
          {card.cta}
        </span>
      </div>
    </div>,
    size,
  );
}
