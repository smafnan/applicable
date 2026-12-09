import type { ApplicationStatus } from "@/lib/types";

export type StatusFilter = ApplicationStatus | "all";

/**
 * The filter to apply: the chosen status while some application still has
 * it, otherwise "all". Without this, deleting (or re-labelling) the last
 * application of the chosen status left an empty list, and with one
 * application left the chips that could clear the filter are not shown.
 */
export function activeFilter(filter: StatusFilter, counts: ReadonlyMap<ApplicationStatus, number>): StatusFilter {
  return filter !== "all" && counts.get(filter) ? filter : "all";
}
