/**
 * The semantic tones used across the product. Meaning is fixed:
 *
 *   neutral    no particular meaning
 *   accent     primary / selected / informational
 *   matched    emerald — matched, verified, done
 *   close      teal — close match
 *   ai         violet — written or supported by the AI
 *   attention  amber — needs attention
 *   gap        rose — gap, problem, destructive
 *
 * The class maps are literal strings so Tailwind can see every class.
 */
export const TONES = ["neutral", "accent", "matched", "close", "ai", "attention", "gap"] as const;
export type Tone = (typeof TONES)[number];

/** Tinted background + matching hairline + AA text. */
export const TONE_SOFT: Record<Tone, string> = {
  neutral: "bg-neutral-soft border-neutral-line text-neutral-ink",
  accent: "bg-accent-soft border-accent-line text-accent-ink",
  matched: "bg-matched-soft border-matched-line text-matched-ink",
  close: "bg-close-soft border-close-line text-close-ink",
  ai: "bg-ai-soft border-ai-line text-ai-ink",
  attention: "bg-attention-soft border-attention-line text-attention-ink",
  gap: "bg-gap-soft border-gap-line text-gap-ink",
};

/** White background, tinted hairline, AA text. */
export const TONE_OUTLINE: Record<Tone, string> = {
  neutral: "bg-surface border-line-strong text-neutral-ink",
  accent: "bg-surface border-accent-line text-accent-ink",
  matched: "bg-surface border-matched-line text-matched-ink",
  close: "bg-surface border-close-line text-close-ink",
  ai: "bg-surface border-ai-line text-ai-ink",
  attention: "bg-surface border-attention-line text-attention-ink",
  gap: "bg-surface border-gap-line text-gap-ink",
};

/** Solid fill with on-tone text (white on the light looks; AA for every tone in every look). */
export const TONE_SOLID: Record<Tone, string> = {
  neutral: "bg-ink-soft border-ink-soft text-on-tone",
  accent: "bg-accent-600 border-accent-600 text-on-accent",
  matched: "bg-matched-ink border-matched-ink text-on-tone",
  close: "bg-close-ink border-close-ink text-on-tone",
  ai: "bg-ai-ink border-ai-ink text-on-tone",
  attention: "bg-attention-ink border-attention-ink text-on-tone",
  gap: "bg-gap-ink border-gap-ink text-on-tone",
};

/** AA text colour only. */
export const TONE_TEXT: Record<Tone, string> = {
  neutral: "text-neutral-ink",
  accent: "text-accent-ink",
  matched: "text-matched-ink",
  close: "text-close-ink",
  ai: "text-ai-ink",
  attention: "text-attention-ink",
  gap: "text-gap-ink",
};

/** The solid colour as a background (dots, bars, fills). */
export const TONE_FILL: Record<Tone, string> = {
  neutral: "bg-ink-ghost",
  accent: "bg-accent-600",
  matched: "bg-matched",
  close: "bg-close",
  ai: "bg-ai",
  attention: "bg-attention",
  gap: "bg-gap",
};

/** The solid colour as a text/stroke colour (icons, rings via currentColor). */
export const TONE_ICON: Record<Tone, string> = {
  neutral: "text-ink-muted",
  accent: "text-accent-600",
  matched: "text-matched",
  close: "text-close",
  ai: "text-ai",
  attention: "text-attention",
  gap: "text-gap",
};

/** Score bands used by ScoreRing and anywhere a 0–100 match score is coloured. */
export function scoreTone(score: number | null | undefined): Tone {
  if (score === null || score === undefined || Number.isNaN(score)) return "neutral";
  if (score >= 80) return "matched";
  if (score >= 65) return "close";
  if (score >= 45) return "attention";
  return "gap";
}

/** One-word verdict for a score band. */
export function scoreLabel(score: number | null | undefined): string {
  if (score === null || score === undefined || Number.isNaN(score)) return "Not scored";
  if (score >= 80) return "Strong match";
  if (score >= 65) return "Good match";
  if (score >= 45) return "Fair match";
  return "Weak match";
}
