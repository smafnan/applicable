import { flagLocation } from "@/lib/ats/locations";
import type { IntegrityFlag } from "@/lib/types";

/**
 * Identifies one accuracy flag: its kind, where it is and what it quotes.
 * The location matters: "(empty)" for a blanked phone ("Contact › Phone")
 * and for a blanked e-mail ("Contact › Email"), or "40%" in the summary and
 * in a bullet, are different flags, and dismissing one must not hide the
 * others. A fact flag dismissed before each field had its own location
 * ("Contact") counts as dismissed for the one field its card named.
 */
export const flagKey = (f: IntegrityFlag) => `${f.type}|${flagLocation(f).trim().toLowerCase()}|${f.text.trim().toLowerCase()}`;

/** `flags` without the ones the user has dismissed (as recorded in the application's integrity list). */
export function withoutDismissed(flags: IntegrityFlag[], integrity: IntegrityFlag[]): IntegrityFlag[] {
  const dismissed = new Set(integrity.filter((f) => f.dismissed).map(flagKey));
  return flags.filter((f) => !dismissed.has(flagKey(f)));
}

/** One card per flag: drops repeats of the same flag (e.g. found by both the rules and the AI audit). */
export function uniqueFlags(flags: IntegrityFlag[]): IntegrityFlag[] {
  const seen = new Set<string>();
  return flags.filter((f) => {
    const key = flagKey(f);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

/** The application's integrity list with `flag` recorded as dismissed. */
export function dismissFlag(integrity: IntegrityFlag[], flag: IntegrityFlag): IntegrityFlag[] {
  const key = flagKey(flag);
  return [...integrity.filter((f) => flagKey(f) !== key), { ...flag, dismissed: true }];
}
