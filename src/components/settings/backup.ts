import type { AppData, RepairReport } from "@/lib/store";
import { formatDate, pluralize } from "@/lib/utils";

/** "a, b and c" */
function listOf(parts: string[]): string {
  return parts.length <= 1 ? (parts[0] ?? "") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
}

function contents(data: AppData, own: boolean): string {
  const name = data.profile?.contact.fullName.trim();
  const profile = data.profile ? (own ? "your profile" : name ? `the profile of ${name}` : "a profile") : "no profile";
  // "This replaces no profile and 2 applications" reads wrong: only name what this browser has.
  const parts = own && !data.profile ? [] : [profile];
  parts.push(pluralize(data.applications.length, "application"));
  if (data.customDesigns.length) parts.push(pluralize(data.customDesigns.length, "custom design"));
  return listOf(parts);
}

export interface RestoreSummary {
  /** What is in this browser now and what replaces it. */
  description: string;
  /** Parts of the file that could not be read and will be left out. */
  problems: string[];
}

/** The text of the "replace your data?" confirmation for a backup that has been read but not applied. */
export function describeRestore(backup: { data: AppData; report: RepairReport; exportedAt: string | null }, current: AppData): RestoreSummary {
  const date = backup.exportedAt ? formatDate(backup.exportedAt) : "";
  const source = `the backup${date ? ` from ${date}` : ""}: ${contents(backup.data, false)}.`;
  const empty = !current.profile && !current.applications.length && !current.customDesigns.length;
  // importData replaces every setting except the credentials, which backups never contain.
  const settings = "Your settings are replaced with the backup’s: model, paper size, default design and drafting defaults.";
  const kept = "Your API key and access code are kept.";
  const description = empty
    ? `This restores ${source} ${settings} ${kept}`
    : `This replaces ${contents(current, true)} in this browser with ${source} ${settings} Anything added or changed since the backup was made will be lost. ${kept}`;
  const problems: string[] = [];
  const { report } = backup;
  if (report.profileReset) problems.push("The profile in the file couldn’t be read, so there will be no profile.");
  if (report.droppedApplications) problems.push(`${pluralize(report.droppedApplications, "application")} in the file couldn’t be read and will be left out.`);
  if (report.droppedDesigns) problems.push(`${pluralize(report.droppedDesigns, "design")} in the file couldn’t be read and will be left out.`);
  if (report.settingsReset) problems.push("Some settings in the file couldn’t be read and will go back to their defaults.");
  return { description, problems };
}
