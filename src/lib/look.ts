/**
 * The look the whole app wears: one of five visual worlds, chosen with the
 * switch in the sidebar (or the dock on the tracker) and kept in this browser.
 *
 * The look lives on `<html data-look="…">`. Every colour, face, radius and
 * shadow is a CSS custom property that the look's stylesheet overrides, so
 * React never re-renders to change it. An inline script in the root layout
 * (`LOOK_SCRIPT`) sets the attribute before the first paint, so a saved look
 * never flashes the default one first.
 */

export const LOOK_IDS = ["orbit", "dispatch", "nightline", "readout", "plain"] as const;
export type LookId = (typeof LOOK_IDS)[number];

export const DEFAULT_LOOK: LookId = "orbit";

export const LOOK_NAMES: Record<LookId, string> = {
  orbit: "Orbit",
  dispatch: "Dispatch",
  nightline: "Night Line",
  readout: "Readout",
  plain: "Plain",
};

/** One line each, for the switch's tooltips and the settings page. */
export const LOOK_BLURBS: Record<LookId, string> = {
  orbit: "Night sky, cobalt and gold",
  dispatch: "Shipping labels on a black belt",
  nightline: "A night-service transit map",
  readout: "One white ink on black",
  plain: "The light, quiet original",
};

export const LOOK_STORAGE_KEY = "applicable-look";
/** Where the tracker kept its look before the switch covered the whole app. */
export const OLD_LOOK_STORAGE_KEY = "applicable-tracker-look";
export const LOOK_EVENT = "applicable-look";

export function isLookId(value: unknown): value is LookId {
  return typeof value === "string" && (LOOK_IDS as readonly string[]).includes(value);
}

/** A look named after the # in the address wins, then the saved one, then the default. */
export function resolveLook(hash: string | null | undefined, saved: string | null | undefined, oldSaved?: string | null): LookId {
  const named = (hash ?? "").replace(/^#/, "");
  if (isLookId(named)) return named;
  if (isLookId(saved)) return saved;
  if (isLookId(oldSaved)) return oldSaved;
  return DEFAULT_LOOK;
}

/**
 * Runs in `<head>` before the page paints. Kept to plain ES5 and in step with
 * `resolveLook` (a test runs it against the same cases). A look named in the
 * address is also saved, so it stays when the next page opens.
 */
export const LOOK_SCRIPT = `(function(){try{var ids=${JSON.stringify(LOOK_IDS)};var d=document.documentElement;var h=location.hash.slice(1);var s=null,o=null;try{s=localStorage.getItem(${JSON.stringify(LOOK_STORAGE_KEY)});o=localStorage.getItem(${JSON.stringify(OLD_LOOK_STORAGE_KEY)})}catch(e){}var id=ids.indexOf(h)>=0?h:ids.indexOf(s)>=0?s:ids.indexOf(o)>=0?o:${JSON.stringify(DEFAULT_LOOK)};if(ids.indexOf(h)>=0){try{localStorage.setItem(${JSON.stringify(LOOK_STORAGE_KEY)},h)}catch(e){}}d.setAttribute("data-look",id)}catch(e){}})()`;
