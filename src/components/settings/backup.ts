import { defaultSettings, type AppData, type RepairReport } from "@/lib/store";
import type { Settings } from "@/lib/types";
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

/**
 * The settings a restore replaces (all but the credentials and the choice of
 * AI engine, which backups never contain), as text that compares by value
 * whatever the key order.
 */
function restoredSettings(settings: Settings): string {
  const { apiKey: _apiKey, accessCode: _accessCode, engine: _engine, localModel: _localModel, gptModel: _gptModel, ...rest } = settings;
  const sorted = (_key: string, value: unknown) =>
    value && typeof value === "object" && !Array.isArray(value) ? Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))) : value;
  return JSON.stringify(rest, sorted);
}

/**
 * What a restore does to the settings. "Model" and "Drafting defaults" are
 * what the Settings page calls them; the latter covers paper size, default
 * design and the drafting options.
 */
function settingsChange(backup: Settings, current: Settings): string {
  const theirs = restoredSettings(backup);
  if (theirs === restoredSettings(current)) return "The model and drafting defaults in Settings stay as they are.";
  // A file without settings (for example one made by hand) restores the defaults, and
  // so does one exported with the defaults: the parsed file cannot tell them apart.
  if (theirs === restoredSettings(defaultSettings())) return "The model and drafting defaults in Settings are reset to the standard ones.";
  return "The model and drafting defaults in Settings are replaced with the backup’s.";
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
  // importData replaces every setting except the credentials.
  const settings = settingsChange(backup.data.settings, current.settings);
  const kept = "Your API key, access code and choice of AI engine are kept.";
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
