"use client";

import { gsap } from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import { useLayoutEffect, type DependencyList, type RefObject } from "react";

export interface MotionKit {
  gsap: typeof gsap;
  ScrollTrigger: typeof ScrollTrigger;
  /** The user asked their system for less motion: no scrubbing, no travel, only short fades. */
  reduced: boolean;
  root: HTMLElement;
}

let registered = false;

/**
 * Runs `build` with GSAP, scoped to `root`, before the first paint, and undoes
 * everything it set up when the component goes away or `deps` change.
 *
 * Content is in its final place without this: the animation is something that
 * happens to a finished page, so a page where it does not run (a test, a
 * browser without matchMedia) is still complete.
 */
export function useMotion(root: RefObject<HTMLElement | null>, build: (kit: MotionKit) => void | (() => void), deps: DependencyList): void {
  useLayoutEffect(() => {
    const el = root.current;
    if (!el || typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    if (!registered) {
      gsap.registerPlugin(ScrollTrigger);
      registered = true;
    }
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    let cleanup: void | (() => void);
    const ctx = gsap.context(() => {
      cleanup = build({ gsap, ScrollTrigger, reduced, root: el });
    }, el);
    return () => {
      cleanup?.();
      ctx.revert();
    };
    // The caller lists what the animation depends on.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}

/**
 * The reveals every look shares, driven by attributes so each look only writes
 * its own signature moment:
 * - `data-reveal`: rises into place when it scrolls into view.
 * - `data-grow="x|y"`: a bar that grows from its baseline when it scrolls into view.
 * - `data-count="42"`: a figure that counts up to its value.
 */
export function sharedReveals({ gsap, ScrollTrigger, reduced, root }: MotionKit): void {
  const reveals = gsap.utils.toArray<HTMLElement>("[data-reveal]", root);
  if (reveals.length) {
    gsap.set(reveals, { opacity: 0, y: reduced ? 0 : 28 });
    ScrollTrigger.batch(reveals, {
      start: "top 88%",
      once: true,
      onEnter: (batch) => gsap.to(batch, { opacity: 1, y: 0, duration: reduced ? 0.2 : 0.9, ease: "expo.out", stagger: reduced ? 0 : 0.07, overwrite: true }),
    });
  }
  if (!reduced) {
    for (const bar of gsap.utils.toArray<HTMLElement | SVGElement>("[data-grow]", root)) {
      const axis = bar.getAttribute("data-grow") === "y" ? "scaleY" : "scaleX";
      gsap.from(bar, {
        [axis]: 0,
        duration: 1.1,
        ease: "expo.out",
        delay: Number(bar.getAttribute("data-delay") ?? 0),
        scrollTrigger: { trigger: bar.closest("[data-grow-group]") ?? bar, start: "top 85%", once: true },
      });
    }
    for (const figure of gsap.utils.toArray<HTMLElement>("[data-count]", root)) {
      const target = Number(figure.getAttribute("data-count"));
      if (!Number.isFinite(target) || target === 0) continue;
      const suffix = figure.getAttribute("data-suffix") ?? "";
      const pad = Number(figure.getAttribute("data-pad") ?? 0);
      const state = { value: 0 };
      const write = () => {
        figure.textContent = String(Math.round(state.value)).padStart(pad, "0") + suffix;
      };
      gsap.to(state, { value: target, duration: 1.4, ease: "expo.out", onUpdate: write, onComplete: write, scrollTrigger: { trigger: figure, start: "top 92%", once: true } });
    }
  }
}
