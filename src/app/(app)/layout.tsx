import { Suspense } from "react";
import { BottomNav, NavBar } from "@/app/_ui/BottomNav";
import { CrewStamp } from "@/app/_ui/CrewStamp";
import { ScrollReset } from "@/app/_ui/ScrollReset";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col pb-28 lg:max-w-[calc(40rem+14rem)] lg:pb-10 lg:pl-56">
        {children}
      </main>
      <CrewStamp />
      {/* Reads the URL, so inside Suspense (cacheComponents), like the nav. */}
      <Suspense fallback={null}>
        <ScrollReset />
      </Suspense>
      <Suspense fallback={<NavBar path={null} />}>
        <BottomNav />
      </Suspense>
    </>
  );
}
