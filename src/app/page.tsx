// Placeholder until M1 (Home: this week). See docs/DESIGN.md §10.
export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-md flex-1 flex-col gap-4 px-5 py-10">
      <h1 className="font-display text-4xl font-bold tracking-tight">ocaptain</h1>
      <p className="text-ink-2">
        Lineups, RSVPs and costs for a volleyball crew that plays leagues, tournaments, pickup and open gym.
      </p>
      <p className="rounded-2xl border border-line bg-surface p-4 text-sm text-ink-2">
        Under construction. The domain model and data layer are in place (M0). Screens arrive in M1.
      </p>
    </main>
  );
}
