"use client";

import { useEffect } from "react";

/**
 * Starts each scene of the landing page when the reader reaches it. The page is complete without this: only a scene still below the screen is set back to its first
 * frame, so nothing blinks on load, and a reader without scripts or with reduced motion sees the finished picture.
 */
export function LandingMotion() {
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches || !("IntersectionObserver" in window)) return;
    const waiting = [...document.querySelectorAll<HTMLElement>("[data-scene]")].filter((e) => e.getBoundingClientRect().top > innerHeight * 0.92);
    const play = (e: HTMLElement) => (e.dataset.scene = "play");
    const io = new IntersectionObserver(
      (seen) => seen.forEach((x) => { if (x.isIntersecting) { play(x.target as HTMLElement); io.unobserve(x.target); } }),
      { rootMargin: "0px 0px -14% 0px", threshold: 0.12 },
    );
    waiting.forEach((e) => { e.dataset.scene = "wait"; io.observe(e); });
    return () => { io.disconnect(); waiting.forEach(play); };
  }, []);
  return null;
}
