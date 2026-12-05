import { Suspense } from "react";
import { BottomNav, NavBar } from "@/app/_ui/BottomNav";
import { CrewStamp } from "@/app/_ui/CrewStamp";
import { ScrollReset } from "@/app/_ui/ScrollReset";

export default function AppLayout({ children }: LayoutProps<"/">) {
  return (
    <>
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col pb-28">{children}</main>
      <CrewStamp />
      <ScrollReset />
      <Suspense fallback={<NavBar path={null} />}>
        <BottomNav />
      </Suspense>
    </>
  );
}
