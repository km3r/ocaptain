"use client";
/**
 * Open every new page at its top (UX review 2026-12-05 #1). Next keeps the scroll
 * position when the new page's first element counts as visible, so opening an event
 * from a scrolled Home landed mid-page, with its title and date off screen.
 * Back and forward keep the browser's restored position.
 */
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

export function ScrollReset() {
  const path = usePathname();
  const last = useRef(path);
  const popped = useRef(false);
  useEffect(() => {
    const onPop = () => {
      popped.current = true;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useEffect(() => {
    if (last.current === path) return;
    last.current = path;
    if (popped.current) {
      popped.current = false;
      return;
    }
    if (!window.location.hash) window.scrollTo(0, 0);
  }, [path]);
  return null;
}
