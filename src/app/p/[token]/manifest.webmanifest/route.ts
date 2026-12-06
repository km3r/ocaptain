/**
 * A player's own install manifest: "Add to home screen" from a player link
 * opens that link, not the organizer sign-in. No DB read; a bad token just
 * opens the "link not working" page.
 */
export async function GET(_req: Request, { params }: RouteContext<"/p/[token]/manifest.webmanifest">) {
  const { token } = await params;
  const home = `/p/${encodeURIComponent(token)}`;
  return Response.json(
    {
      name: "My games · ocaptain",
      short_name: "My games",
      id: home,
      start_url: home,
      scope: home,
      display: "standalone",
      background_color: "#f6f6f3",
      theme_color: "#f6f6f3",
      // The crew's emoji on its colour (./icon/[size], ADR 0015).
      icons: [
        { src: `${home}/icon/192`, sizes: "192x192", type: "image/png" },
        { src: `${home}/icon/512`, sizes: "512x512", type: "image/png" },
        { src: `${home}/icon/maskable`, sizes: "512x512", type: "image/png", purpose: "maskable" },
      ],
    },
    { headers: { "Content-Type": "application/manifest+json" } },
  );
}
