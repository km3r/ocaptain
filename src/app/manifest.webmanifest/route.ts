/**
 * The one installable app (ADR 0016 addendum 2026-12-08): the same id, name and icon whichever page it's
 * installed from, starting at /start, which sends each person to their place (src/lib/app-home.ts). A player
 * without an account installs it from their link, whose page passes that link as `home`.
 */
import { appHome, startUrl } from "@/lib/app-home";

export function GET(req: Request) {
  const home = appHome(new URL(req.url).searchParams.get("home"));
  return Response.json(
    {
      name: "ocaptain",
      short_name: "ocaptain",
      description: "Lineups, RSVPs and costs for a volleyball crew that plays everywhere.",
      id: "/",
      start_url: startUrl(home),
      scope: "/",
      display: "standalone",
      background_color: "#f6f6f3",
      theme_color: "#f6f6f3",
      icons: [
        { src: "/icon/192", sizes: "192x192", type: "image/png" },
        { src: "/icon/512", sizes: "512x512", type: "image/png" },
        { src: "/icon/maskable", sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    {
      headers: {
        "Content-Type": "application/manifest+json",
        // With `home` it carries someone's link: theirs to keep, not a shared cache's.
        "Cache-Control": home ? "private, no-cache" : "public, max-age=3600",
        "Referrer-Policy": "no-referrer",
      },
    },
  );
}
