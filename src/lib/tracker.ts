/**
 * The application tracker's logic: what a status means, how a change of
 * status is recorded, and the figures and chart series worked out from the
 * applications. Everything here is a pure function of the applications and a
 * "now" passed in, so it can be tested and never depends on the clock.
 */
import { applicationSchema, type Application, type ApplicationStatus, type StatusChange } from "./types";

export const STATUS_LABEL: Record<ApplicationStatus, string> = {
  draft: "Draft",
  ready: "Ready to send",
  applied: "Applied",
  screening: "Screening",
  interview: "Interview",
  offer: "Offer",
  accepted: "Accepted",
  rejected: "Rejected",
  withdrawn: "Withdrawn",
};

/** Sent and still open: something is awaited from the employer, or from the user. */
export const OPEN_STATUSES: readonly ApplicationStatus[] = ["applied", "screening", "interview", "offer"];
/** Over, one way or the other. */
export const ENDED_STATUSES: readonly ApplicationStatus[] = ["accepted", "rejected", "withdrawn"];
/** Not sent yet. These never count as applications in the figures. */
export const UNSENT_STATUSES: readonly ApplicationStatus[] = ["draft", "ready"];
/** The employer has answered: any step after "applied" that is not the user's own withdrawal. */
const REPLY_STATUSES: readonly ApplicationStatus[] = ["screening", "interview", "offer", "accepted", "rejected"];

/** How far each status is along the way to an offer. An ending keeps the stage reached before it. */
const STAGE_RANK: Partial<Record<ApplicationStatus, number>> = { applied: 1, screening: 2, interview: 3, offer: 4, accepted: 5 };

/** Days without news after which a sent application counts as gone quiet. */
export const QUIET_AFTER_DAYS = 14;

const DAY_MS = 86_400_000;

export const isSent = (status: ApplicationStatus) => !UNSENT_STATUSES.includes(status);
export const isOpen = (status: ApplicationStatus) => OPEN_STATUSES.includes(status);

/** The calendar day of a moment, as YYYY-MM-DD in local time. */
export function dayOf(moment: Date | number | string): string {
  const d = new Date(moment);
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** Local midnight of a YYYY-MM-DD day (or of a full date), in ms; null when it cannot be read. */
export function dayStart(day: string | null | undefined): number | null {
  if (!day) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(day);
  const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(day);
  if (Number.isNaN(d.getTime())) return null;
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Whole days from one day to another (negative when `to` is earlier). */
export function daysBetween(from: string | number, to: string | number): number {
  const a = typeof from === "number" ? dayStart(dayOf(from)) : dayStart(from);
  const b = typeof to === "number" ? dayStart(dayOf(to)) : dayStart(to);
  if (a === null || b === null) return 0;
  return Math.round((b - a) / DAY_MS);
}

/**
 * The application with a new status, and the change written into its history.
 * The first time it is sent, the day is kept as the day applied (unless the
 * user has set one). Setting the status it already has changes nothing.
 */
export function withStatus(app: Application, status: ApplicationStatus, at: string, note = ""): Application {
  if (status === app.status && app.history.length > 0) return app;
  const history: StatusChange[] = [...app.history];
  if (history.length === 0 || history[history.length - 1].status !== status) history.push({ at, status, note });
  const appliedOn = app.tracking.appliedOn ?? (isSent(status) ? dayOf(at) : null);
  return { ...app, status, history, tracking: { ...app.tracking, appliedOn } };
}

/**
 * Keeps the history true to the status. Called by the store on every edit, so
 * a status changed anywhere in the app is recorded with its date.
 */
export function recordStatus(before: Application, after: Application, at: string): Application {
  if (after.status === before.status) return after;
  // The edit already wrote the change itself (withStatus).
  if (after.history.length > before.history.length && after.history[after.history.length - 1].status === after.status) return after;
  return withStatus({ ...after, status: before.status }, after.status, at);
}

/** The day the application was sent, or null when it was not, or when nobody recorded it. */
export function appliedDay(app: Application): string | null {
  if (app.tracking.appliedOn) return app.tracking.appliedOn;
  const sent = app.history.find((h) => isSent(h.status));
  return sent ? dayOf(sent.at) : null;
}

/** The day of the latest news: the last status change, else the day applied. Null when neither is known. */
export function lastNewsDay(app: Application): string | null {
  const last = app.history[app.history.length - 1];
  const applied = appliedDay(app);
  const lastDay = last ? dayOf(last.at) : null;
  if (lastDay && applied) return lastDay > applied ? lastDay : applied;
  return lastDay ?? applied;
}

/** Days since the latest news; null when no date is known. */
export function quietDays(app: Application, now: number): number | null {
  const day = lastNewsDay(app);
  return day ? Math.max(0, daysBetween(day, dayOf(now))) : null;
}

/** Sent, waiting to hear, and nothing for two weeks or more. */
export function isQuiet(app: Application, now: number): boolean {
  if (app.status !== "applied" && app.status !== "screening") return false;
  const days = quietDays(app, now);
  return days !== null && days >= QUIET_AFTER_DAYS;
}

/** The furthest stage the application reached, from its history and its status. 0 when it was never sent. */
export function stageReached(app: Application): number {
  const ranks = [app.status, ...app.history.map((h) => h.status)].map((s) => STAGE_RANK[s] ?? 0);
  const reached = Math.max(0, ...ranks);
  // Sent, then ended with no step recorded in between: it got as far as "applied".
  return reached === 0 && isSent(app.status) ? 1 : reached;
}

/** The first answer from the employer: the day, and how many days after applying. Null when there is none, or the dates are not known. */
export function firstReply(app: Application): { day: string; afterDays: number | null } | null {
  const reply = app.history.find((h) => REPLY_STATUSES.includes(h.status));
  if (!reply) return REPLY_STATUSES.includes(app.status) ? { day: "", afterDays: null } : null;
  const applied = appliedDay(app);
  const day = dayOf(reply.at);
  return { day, afterDays: applied ? Math.max(0, daysBetween(applied, day)) : null };
}

function median(values: number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

export interface TrackerSummary {
  /** Applications sent (drafts and ready-to-send ones are not counted). */
  sent: number;
  /** Still being written or waiting to be sent. */
  unsent: number;
  /** Sent, no interview yet: applied or in screening. */
  waiting: number;
  interviews: number;
  /** An offer on the table, or accepted. */
  offers: number;
  /** Rejected or withdrawn. */
  closed: number;
  /** Among the waiting ones: no news for two weeks or more. */
  quiet: number;
  /** Sent and still open (waiting, interview or offer). */
  open: number;
  /** Sent applications the employer answered. */
  replied: number;
  /** replied / sent, 0 to 1; null when nothing was sent. */
  replyRate: number | null;
  /** Median days from applying to the first answer; null when no answer has both dates. */
  medianReplyDays: number | null;
  byStatus: Record<ApplicationStatus, number>;
}

export function summarize(apps: readonly Application[], now: number): TrackerSummary {
  const byStatus = Object.fromEntries(Object.keys(STATUS_LABEL).map((s) => [s, 0])) as Record<ApplicationStatus, number>;
  for (const app of apps) byStatus[app.status] += 1;
  const sentApps = apps.filter((a) => isSent(a.status));
  const replies = sentApps.map(firstReply).filter((r): r is NonNullable<ReturnType<typeof firstReply>> => r !== null);
  return {
    sent: sentApps.length,
    unsent: apps.length - sentApps.length,
    waiting: byStatus.applied + byStatus.screening,
    interviews: byStatus.interview,
    offers: byStatus.offer + byStatus.accepted,
    closed: byStatus.rejected + byStatus.withdrawn,
    quiet: apps.filter((a) => isQuiet(a, now)).length,
    open: sentApps.filter((a) => isOpen(a.status)).length,
    replied: replies.length,
    replyRate: sentApps.length ? replies.length / sentApps.length : null,
    medianReplyDays: median(replies.map((r) => r.afterDays).filter((d): d is number => d !== null)),
    byStatus,
  };
}

export interface FunnelStep {
  key: "applied" | "screening" | "interview" | "offer";
  label: string;
  /** Applications that got at least this far. */
  count: number;
  /** Share of the sent applications, 0 to 1. */
  share: number;
}

/** How many sent applications got at least as far as each stage. */
export function funnel(apps: readonly Application[]): FunnelStep[] {
  const reached = apps.filter((a) => isSent(a.status)).map(stageReached);
  const sent = reached.length;
  const steps: Array<[FunnelStep["key"], string, number]> = [
    ["applied", "Applied", 1],
    ["screening", "Screening", 2],
    ["interview", "Interview", 3],
    ["offer", "Offer", 4],
  ];
  return steps.map(([key, label, rank]) => {
    const count = reached.filter((r) => r >= rank).length;
    return { key, label, count, share: sent ? count / sent : 0 };
  });
}

export interface WeekPoint {
  /** Monday of the week (YYYY-MM-DD). */
  weekStart: string;
  /** Applications sent that week. */
  sent: number;
  /** First answers from employers that week. */
  replies: number;
}

/** Monday of the week a day falls in, as local midnight in ms. */
function weekStartOf(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return d.getTime();
}

/** Applications sent and first answers received, per week, for the last `weeks` weeks up to now. */
export function weeklyActivity(apps: readonly Application[], now: number, weeks = 12): WeekPoint[] {
  const last = weekStartOf(now);
  const points: WeekPoint[] = [];
  const index = new Map<string, WeekPoint>();
  for (let i = weeks - 1; i >= 0; i--) {
    const d = new Date(last);
    d.setDate(d.getDate() - i * 7);
    const point = { weekStart: dayOf(d), sent: 0, replies: 0 };
    points.push(point);
    index.set(point.weekStart, point);
  }
  const bucket = (day: string | null) => {
    const start = dayStart(day);
    return start === null ? undefined : index.get(dayOf(weekStartOf(start)));
  };
  for (const app of apps) {
    if (!isSent(app.status)) continue;
    const sent = bucket(appliedDay(app));
    if (sent) sent.sent += 1;
    const reply = bucket(firstReply(app)?.day || null);
    if (reply) reply.replies += 1;
  }
  return points;
}

export interface SourceRow {
  source: string;
  sent: number;
  replied: number;
  /** Got as far as an interview. */
  interviews: number;
}

/** Where the sent applications came from, most used first. Applications without a source are grouped as "Not noted". */
export function bySource(apps: readonly Application[]): SourceRow[] {
  const rows = new Map<string, SourceRow>();
  for (const app of apps) {
    if (!isSent(app.status)) continue;
    const source = app.tracking.source.trim() || "Not noted";
    const row = rows.get(source) ?? { source, sent: 0, replied: 0, interviews: 0 };
    row.sent += 1;
    if (firstReply(app)) row.replied += 1;
    if (stageReached(app) >= 3) row.interviews += 1;
    rows.set(source, row);
  }
  return [...rows.values()].sort((a, b) => b.sent - a.sent || a.source.localeCompare(b.source));
}

export interface DueItem {
  appId: string;
  kind: "next-step" | "follow-up";
  /** What to do, in words. */
  text: string;
  /** The day it is due (YYYY-MM-DD); for a follow-up, the day it went quiet. */
  day: string;
  /** Days until it is due: negative when overdue, 0 today. */
  inDays: number;
}

/**
 * What needs doing: next steps the user set that are due within `ahead` days
 * (or overdue), and a follow-up for each application that has gone quiet and
 * has no next step set. Most urgent first.
 */
export function dueItems(apps: readonly Application[], now: number, ahead = 7): DueItem[] {
  const today = dayOf(now);
  const items: DueItem[] = [];
  for (const app of apps) {
    if (ENDED_STATUSES.includes(app.status)) continue;
    const who = companyOf(app);
    if (app.tracking.nextStepOn) {
      const inDays = daysBetween(today, app.tracking.nextStepOn);
      if (inDays <= ahead) items.push({ appId: app.id, kind: "next-step", text: app.tracking.nextStep.trim() || `Next step with ${who}`, day: app.tracking.nextStepOn, inDays });
    } else if (isQuiet(app, now)) {
      const quiet = quietDays(app, now) ?? QUIET_AFTER_DAYS;
      items.push({ appId: app.id, kind: "follow-up", text: `Follow up with ${who}: no news for ${quiet} days`, day: today, inDays: 0 });
    }
  }
  return items.sort((a, b) => a.inDays - b.inDays || a.text.localeCompare(b.text));
}

export const companyOf = (app: Application) => app.analysis.company.trim() || "Unnamed company";
export const roleOf = (app: Application) => app.analysis.title.trim() || "Untitled role";

/** The history to show: the recorded one, or, for an application from before the tracker, what its status alone tells. */
export function timelineOf(app: Application): StatusChange[] {
  if (app.history.length > 0) return app.history;
  return [{ at: app.createdAt, status: UNSENT_STATUSES.includes(app.status) ? app.status : "draft", note: "" }];
}

export interface LoggedInput {
  company: string;
  title: string;
  status: ApplicationStatus;
  /** YYYY-MM-DD; used when the status is a sent one. */
  appliedOn: string | null;
  url?: string;
  location?: string;
  source?: string;
  notes?: string;
}

/** An application the user sent elsewhere and only wants to track: no posting analysis and no documents. */
export function loggedApplication(input: LoggedInput, id: string, at: string): Application {
  const sent = isSent(input.status);
  const appliedOn = sent ? input.appliedOn || dayOf(at) : null;
  // The history starts on the day applied, so the figures use the real date, not the day it was typed in.
  const first = appliedOn ? new Date(dayStart(appliedOn) ?? Date.parse(at)).toISOString() : at;
  const history: StatusChange[] = sent && input.status !== "applied" ? [{ at: first, status: "applied", note: "" }, { at, status: input.status, note: "" }] : [{ at: sent ? first : at, status: input.status, note: "" }];
  return applicationSchema.parse({
    id,
    createdAt: at,
    updatedAt: at,
    status: input.status,
    origin: "logged",
    job: { url: input.url?.trim() ?? "", source: input.url?.trim() ? "url" : "paste" },
    analysis: { title: input.title.trim(), company: input.company.trim(), location: input.location?.trim() ?? "" },
    resume: {},
    notes: input.notes?.trim() ?? "",
    history,
    tracking: { appliedOn, source: input.source?.trim() ?? "" },
  });
}

/**
 * The status the application had at a moment in the past; null when it had not
 * been sent by then. At or after `now` it is simply its status today, so an
 * application saved before the tracker kept dates still shows up in the present.
 */
export function statusAt(app: Application, moment: number, now: number): ApplicationStatus | null {
  if (!isSent(app.status)) return null;
  if (moment >= now) return app.status;
  const applied = dayStart(appliedDay(app));
  if (applied === null || applied > moment) return null;
  let status: ApplicationStatus = "applied";
  for (const change of app.history) {
    if (isSent(change.status) && Date.parse(change.at) <= moment) status = change.status;
  }
  return status;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * The figures read out in plain sentences: what was sent and answered, how
 * long answers take, which source works, what has gone quiet and the pace.
 * Only says what the numbers support; with nothing sent it says so.
 */
export function insights(apps: readonly Application[], now: number): string[] {
  const s = summarize(apps, now);
  if (s.sent === 0) return ["Nothing is marked as sent yet. The figures start with the first application you mark as applied."];
  const lines: string[] = [];
  const share = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;
  lines.push(`${plural(s.sent, "application", "applications")} sent. ${s.replied === 0 ? "No employer has answered yet." : `${plural(s.replied, "employer has", "employers have")} answered: ${share(s.replied, s.sent)}.`}`);
  if (s.medianReplyDays !== null) lines.push(`An answer takes a median of ${plural(Math.round(s.medianReplyDays), "day", "days")}. After that, silence is worth a follow-up.`);
  const reachedInterview = apps.filter((a) => isSent(a.status) && stageReached(a) >= 3).length;
  if (reachedInterview > 0) lines.push(`${reachedInterview} of ${s.sent} reached an interview: ${share(reachedInterview, s.sent)}.`);
  const sources = bySource(apps).filter((row) => row.sent >= 3 && row.source !== "Not noted");
  if (sources.length >= 2) {
    const best = [...sources].sort((a, b) => b.replied / b.sent - a.replied / a.sent)[0];
    if (best.replied / best.sent > s.replied / s.sent) lines.push(`${best.source} answers most often: ${best.replied} of ${best.sent}, against ${share(s.replied, s.sent)} overall.`);
  }
  if (s.quiet > 0) lines.push(`${plural(s.quiet, "application has", "applications have")} had no news for ${QUIET_AFTER_DAYS} days or more.`);
  const weeks = weeklyActivity(apps, now, 8);
  const recent = weeks.slice(4).reduce((n, w) => n + w.sent, 0);
  const before = weeks.slice(0, 4).reduce((n, w) => n + w.sent, 0);
  if (recent + before > 0) lines.push(`${recent} sent in the last four weeks, ${before} in the four before.`);
  return lines;
}
