"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { clamp, cn } from "@/lib/utils";
import { TONE_ICON, scoreLabel, scoreTone, type Tone } from "./tones";

export interface ScoreRingProps {
  /** 0–100, or `null` when there is no score yet. */
  value: number | null;
  /** Diameter in px, 32–160. */
  size?: number;
  /** Ring thickness in px. Defaults to a thickness that suits the size. */
  strokeWidth?: number;
  /** What the score measures, for assistive tech. */
  label?: string;
  /** Small caption under the number; shown from 88px up. */
  caption?: ReactNode;
  /** Override the colour band (≥80 emerald, ≥65 teal, ≥45 amber, else rose). */
  tone?: Tone;
  /** Count up and sweep the ring when the value appears or changes. */
  animate?: boolean;
  className?: string;
}

const DURATION_MS = 850;
const easeOutCubic = (t: number) => 1 - (1 - t) ** 3;

function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/**
 * The match score as a ring with the number in the display face.
 * Colour follows the score band so a glance is enough.
 */
export function ScoreRing({
  value,
  size = 64,
  strokeWidth,
  label = "Match score",
  caption,
  tone,
  animate = true,
  className,
}: ScoreRingProps) {
  const diameter = clamp(Math.round(size), 32, 160);
  const target = value === null || Number.isNaN(value) ? null : clamp(Math.round(value), 0, 100);
  const stroke = strokeWidth ?? Math.max(3, Math.round(diameter * 0.085));
  const radius = (diameter - stroke) / 2;
  const circumference = 2 * Math.PI * radius;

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

  const resolvedTone = tone ?? scoreTone(target);
  const fontSize = Math.max(11, Math.round(diameter * (target === 100 ? 0.3 : 0.34)));
  const showCaption = caption !== undefined && caption !== null && diameter >= 88;
  const accessibleLabel =
    target === null ? `${label}: not scored yet` : `${label}: ${target} out of 100, ${scoreLabel(target).toLowerCase()}`;

  return (
    <div
      role="img"
      aria-label={accessibleLabel}
      className={cn("relative inline-flex shrink-0 items-center justify-center", TONE_ICON[resolvedTone], className)}
      style={{ width: diameter, height: diameter }}
    >
      <svg width={diameter} height={diameter} viewBox={`0 0 ${diameter} ${diameter}`} className="-rotate-90" aria-hidden="true">
        <circle
          cx={diameter / 2}
          cy={diameter / 2}
          r={radius}
          fill="none"
          strokeWidth={stroke}
          className="stroke-ink/8"
          strokeDasharray={target === null ? `${stroke * 0.9} ${stroke * 1.4}` : undefined}
        />
        {target === null ? null : (
          <circle
            cx={diameter / 2}
            cy={diameter / 2}
            r={radius}
            fill="none"
            stroke="currentColor"
            strokeWidth={stroke}
            strokeLinecap="round"
            strokeDasharray={circumference}
            strokeDashoffset={circumference * (1 - shown / 100)}
            opacity={shown < 0.5 ? 0 : 1}
          />
        )}
      </svg>
      <span aria-hidden="true" className="absolute inset-0 flex flex-col items-center justify-center text-ink">
        <span className="text-numeral" style={{ fontSize }}>
          {target === null ? "–" : Math.round(shown)}
        </span>
        {showCaption ? (
          <span
            className="mt-1 font-sans font-semibold tracking-wide text-ink-muted uppercase"
            style={{ fontSize: Math.max(9, Math.round(diameter * 0.075)) }}
          >
            {caption}
          </span>
        ) : null}
      </span>
    </div>
  );
}
