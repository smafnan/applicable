"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLayoutEffect, useRef, type RefObject } from "react";
import type { LookId } from "@/lib/look";

/**
 * How each look brings a page's blocks in. Only the direct children of a
 * `[data-page]` container move (headers, sections, the list), never the
 * controls inside them, and every inline style is cleared when the move ends.
 */
const ENTRANCES: Record<LookId, { from: gsap.TweenVars; to: gsap.TweenVars }> = {
  // Rising out of the dark, slow to settle.
  orbit: { from: { y: 28, opacity: 0, scale: 0.985 }, to: { y: 0, opacity: 1, scale: 1, duration: 0.95, ease: "expo.out", stagger: 0.07 } },
  // Off the belt: quick, hard stop.
  dispatch: { from: { x: -36, opacity: 0 }, to: { x: 0, opacity: 1, duration: 0.42, ease: "power4.out", stagger: 0.05 } },
  // Pulling into the station from the left.
  nightline: { from: { x: -56, opacity: 0 }, to: { x: 0, opacity: 1, duration: 0.85, ease: "power3.out", stagger: 0.08 } },
  // Printed in, left to right, in steps.
  readout: {
    from: { clipPath: "inset(0 100% 0 0)" },
    to: { clipPath: "inset(0 0% 0 0)", duration: 0.5, ease: "steps(12)", stagger: 0.06 },
  },
  // The original's quiet rise.
  plain: { from: { y: 10, opacity: 0 }, to: { y: 0, opacity: 1, duration: 0.4, ease: "power2.out", stagger: 0.04 } },
};

const CLEAR = "transform,opacity,clipPath";

function blocksIn(root: ParentNode): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>("[data-page] > *"));
}

/**
 * Whether React already owns this node. Server HTML that has not hydrated yet
 * (or was streamed in) must not be touched: an inline style there is a
 * hydration mismatch. React marks the nodes it owns with a fiber key.
 */
function claimed(el: HTMLElement): boolean {
  return Object.keys(el).some((key) => key.startsWith("__reactFiber$"));
}

/**
 * Brings each page's blocks in the way the current look moves, and feeds the
 * page's scroll progress to the shell as `--scroll` (0 to 1) for the looks'
 * scroll-linked decoration. Nothing moves for people who ask for less motion.
 */
export function usePageMotion(mainRef: RefObject<HTMLElement | null>, shellRef: RefObject<HTMLElement | null>, look: LookId, pathname: string | null) {
  // The page and look last shown. On a fresh load the page is already painted
  // from the server, so it stays put; a new page or a new look plays in.
  const last = useRef<string | null>(null);
  useLayoutEffect(() => {
    const main = mainRef.current;
    const shell = shellRef.current;
    // No motion where the page cannot ask about motion (old browsers, test DOMs).
    if (!main || !shell || typeof window.matchMedia !== "function") return;
    gsap.registerPlugin(ScrollTrigger);
    const key = `${look} ${pathname}`;
    const replay = last.current !== null && last.current !== key;
    last.current = key;
    const mm = gsap.matchMedia();

    mm.add("(prefers-reduced-motion: no-preference)", (ctx) => {
      const { from, to } = ENTRANCES[look];
      const seen = new WeakSet<HTMLElement>();

      const bring = (els: HTMLElement[]) => {
        const fresh = els.filter((el) => !seen.has(el) && el.isConnected && claimed(el));
        if (!fresh.length) return;
        fresh.forEach((el) => seen.add(el));
        const fold = window.innerHeight * 0.92;
        const now = fresh.filter((el) => el.getBoundingClientRect().top < fold);
        const later = fresh.filter((el) => !now.includes(el));
        if (now.length) gsap.fromTo(now, from, { ...to, clearProps: CLEAR });
        if (later.length) {
          gsap.set(later, from);
          ScrollTrigger.batch(later, {
            start: "top 94%",
            once: true,
            onEnter: (batch) => gsap.to(batch, { ...to, clearProps: CLEAR, overwrite: true }),
          });
        }
      };

      const present = blocksIn(main);
      if (replay) bring(present);
      else present.forEach((el) => seen.add(el));

      // Blocks that arrive later (data loading in, a step changing) come in the same way.
      const observer = new MutationObserver((records) => {
        const added: HTMLElement[] = [];
        for (const record of records) {
          record.addedNodes.forEach((node) => {
            if (!(node instanceof HTMLElement)) return;
            if (node.hasAttribute("data-page")) added.push(...(Array.from(node.children) as HTMLElement[]));
            else if (node.parentElement?.hasAttribute("data-page")) added.push(node);
            else added.push(...blocksIn(node));
          });
        }
        // Inside the context, so a look or page change reverts these too.
        if (added.length) ctx.add(() => bring(added));
      });
      observer.observe(main, { childList: true, subtree: true });

      // Scroll progress for the shell's decoration.
      const progress = ScrollTrigger.create({
        start: 0,
        end: "max",
        onUpdate: (self) => shell.style.setProperty("--scroll", self.progress.toFixed(4)),
      });

      return () => {
        observer.disconnect();
        progress.kill();
        shell.style.removeProperty("--scroll");
      };
    });

    return () => mm.revert();
  }, [mainRef, shellRef, look, pathname]);
}
