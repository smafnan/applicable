import { useState } from "react";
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

/**
 * The dashboard's status filter. When the chosen status has no applications
 * left, the list falls back to all of them and the choice is forgotten, so an
 * application that gets that status again later (e.g. marked Applied in the
 * workspace) does not quietly narrow the list back to it.
 */
export function useStatusFilter(counts: ReadonlyMap<ApplicationStatus, number>): [StatusFilter, (filter: StatusFilter) => void] {
  const [chosen, setChosen] = useState<StatusFilter>("all");
  const filter = activeFilter(chosen, counts);
  // Adjusting state while rendering (React re-renders straight away, before
  // anything is shown): https://react.dev/learn/you-might-not-need-an-effect
  if (filter !== chosen) setChosen(filter);
  return [filter, setChosen];
}
