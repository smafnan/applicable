"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { clamp, cn } from "@/lib/utils";
import { scoreLabel } from "./tones";

export interface ScoreRingProps {
  /** 0–100, or `null` when there is no score yet. */
  value: number | null;
  /** Side of the mark in px, 32–160. */
  size?: number;
  /** What the score measures, for assistive tech. */
  label?: string;
  /** Small caption under the number; shown from 88px up. */
  caption?: ReactNode;
  /** Count up and slide the plates into place when the value appears or changes. */
  animate?: boolean;
  className?: string;
}

const DURATION_MS = 850;
/** Side of one ink plate as a share of the mark. The rest is how far the plates can drift apart. */
const PLATE = 0.64;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The match score as a register mark: the posting's blue plate and your yellow
 * plate, printed over each other. The better the match, the closer they sit —
 * at 100 they lie in perfect register and the mark is one green square; a weak
 * match leaves blue and yellow showing at the corners. The number is printed
 * on top in key black.
 */
export function ScoreRing({ value, size = 64, label = "Match score", caption, animate = true, className }: ScoreRingProps) {
  const side = clamp(Math.round(size), 32, 160);
  const target = value === null || Number.isNaN(value) ? null : clamp(Math.round(value), 0, 100);

  const [shown, setShown] = useState<number>(animate ? 0 : (target ?? 0));
  const shownRef = useRef(shown);

  useEffect(() => {
    const goal = target ?? 0;
    const from = shownRef.current;
    if (!animate || from === goal || prefersReducedMotion()) {
      shownRef.current = goal;
      setShown(goal);
      return;
    }
    let frame = 0;
    const start = performance.now();
    const tick = (now: number) => {
      const progress = clamp((now - start) / DURATION_MS, 0, 1);
      const next = from + (goal - from) * easeOutCubic(progress);
      shownRef.current = next;
      setShown(next);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target, animate]);

  const plate = Math.round(side * PLATE);
  const travel = side - plate;
  // No score yet: show the plates a fixed third apart, as outlines.
  const drift = target === null ? travel * 0.34 : travel * (1 - shown / 100);
  const lead = (travel - drift) / 2;
  const fontSize = Math.max(12, Math.round(side * (target === 100 ? 0.3 : 0.36)));
  const showCaption = caption !== undefined && caption !== null && side >= 88;
  const accessibleLabel =
    target === null ? `${label}: not scored yet` : `${label}: ${target} out of 100, ${scoreLabel(target).toLowerCase()}`;
  const plateBox = (offset: number) => ({ width: plate, height: plate, left: offset, top: offset });

  return (
    <div
      role="img"
      aria-label={accessibleLabel}
      data-scored={target === null ? undefined : ""}
      className={cn("score-mark relative isolate inline-flex shrink-0 items-center justify-center", className)}
      style={{ width: side, height: side }}
    >
      {target === null ? (
        <>
          <span aria-hidden="true" className="absolute rounded-[1px] border border-dashed border-ask" style={plateBox(lead)} />
          <span aria-hidden="true" className="absolute rounded-[1px] border border-dashed border-you-line" style={plateBox(lead + drift)} />
        </>
      ) : (
        <>
          <span aria-hidden="true" className="absolute rounded-[1px] bg-[#3bb2e6]" style={plateBox(lead)} />
          <span aria-hidden="true" className="absolute rounded-[1px] bg-you mix-blend-multiply" style={plateBox(lead + drift)} />
        </>
      )}
      <span aria-hidden="true" className={cn("relative flex flex-col items-center", target === null ? "text-ink-muted" : "text-ink")}>
        <span className="text-numeral" style={{ fontSize }}>
          {target === null ? "–" : Math.round(shown)}
        </span>
        {showCaption ? (
          <span className="mt-1 font-bold tracking-wide uppercase" style={{ fontSize: Math.max(9, Math.round(side * 0.075)) }}>
            {caption}
          </span>
        ) : null}
      </span>
    </div>
  );
}
