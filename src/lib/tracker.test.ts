import { describe, expect, it } from "vitest";
import { duplicateApplicationRecord } from "./store";
import {
  appliedDay,
  bySource,
  dayOf,
  daysBetween,
  dueItems,
  firstReply,
  funnel,
  insights,
  isQuiet,
  loggedApplication,
  quietDays,
  recordStatus,
  stageReached,
  statusAt,
  summarize,
  timelineOf,
  weeklyActivity,
  withStatus,
} from "./tracker";
import { sampleApplications } from "./tracker-sample";
import { applicationSchema, type Application, type ApplicationStatus } from "./types";

// Wednesday 16 December 2026, midday, local time. Every company below is invented.
const NOW = new Date(2026, 11, 16, 12, 0, 0).getTime();
const ago = (days: number, hour = 10) => {
  const d = new Date(NOW);
  d.setHours(hour, 0, 0, 0);
  d.setDate(d.getDate() - days);
  return d.toISOString();
};

/** An application sent `sentAgo` days ago, then moved through `steps` ([status, days ago]). */
function app(id: string, sentAgo: number | null, steps: Array<[ApplicationStatus, number]> = [], extra: Record<string, unknown> = {}): Application {
  let a = applicationSchema.parse({ id, createdAt: ago((sentAgo ?? 0) + 1), updatedAt: ago(0), job: {}, analysis: { company: `Company ${id}`, title: "Analyst" }, resume: {}, ...extra });
  if (sentAgo !== null) a = withStatus(a, "applied", ago(sentAgo));
  for (const [status, daysAgo] of steps) a = withStatus(a, status, ago(daysAgo));
  return a;
}

describe("recording a change of status", () => {
  it("writes each change into the history with its date, and keeps the day applied", () => {
    const a = app("a", 10, [["screening", 6], ["interview", 2]]);
    expect(a.status).toBe("interview");
    expect(a.history.map((h) => h.status)).toEqual(["applied", "screening", "interview"]);
    expect(a.tracking.appliedOn).toBe(dayOf(ago(10)));
    // Setting the same status again adds nothing.
    expect(withStatus(a, "interview", ago(0))).toBe(a);
  });

  it("does not overwrite a day applied that the user set", () => {
    const set = app("a", null, [], { tracking: { appliedOn: "2026-11-02" } });
    expect(withStatus(set, "applied", ago(0)).tracking.appliedOn).toBe("2026-11-02");
    // A draft or a ready one is not sent, so it gets no day applied.
    expect(withStatus(app("b", null), "ready", ago(0)).tracking.appliedOn).toBeNull();
  });

  it("records a status changed by any edit, once", () => {
    const before = app("a", 5);
    // An edit elsewhere in the app that only sets the status.
    const plain = recordStatus(before, { ...before, status: "interview" }, ago(0));
    expect(plain.history.map((h) => h.status)).toEqual(["applied", "interview"]);
    expect(plain.history.at(-1)?.at).toBe(ago(0));
    // An edit that already wrote the change is left as it is.
    const written = withStatus(before, "rejected", ago(1));
    expect(recordStatus(before, written, ago(0))).toBe(written);
    // No change of status: nothing is added.
    const notes = { ...before, notes: "Called them." };
    expect(recordStatus(before, notes, ago(0))).toBe(notes);
  });

  it("starts a copy as a fresh draft, so it is not counted as sent twice", () => {
    const original = app("a", 20, [["interview", 3]], { tracking: { source: "Referral", nextStep: "Call back", nextStepOn: "2026-12-18" } });
    const copy = duplicateApplicationRecord(original, "copy", ago(0));
    expect(copy).toMatchObject({ status: "draft", history: [{ status: "draft", at: ago(0) }] });
    expect(copy.tracking).toMatchObject({ appliedOn: null, nextStep: "", nextStepOn: null, source: "Referral" });
    expect(summarize([original, copy], NOW)).toMatchObject({ sent: 1, unsent: 1, interviews: 1 });
  });
});

describe("applications from before the tracker", () => {
  // Saved with a status and nothing else: no history, no dates.
  const old = (status: ApplicationStatus) => applicationSchema.parse({ id: `old-${status}`, createdAt: ago(60), updatedAt: ago(1), status, job: {}, analysis: {}, resume: {} });

  it("load with empty tracker fields", () => {
    expect(old("applied")).toMatchObject({ origin: "tailored", history: [], tracking: { appliedOn: null, source: "", nextStepOn: null } });
    // Damaged tracker fields are replaced, not a reason to drop the application.
    const damaged = applicationSchema.parse({ id: "x", createdAt: ago(1), updatedAt: ago(1), job: {}, analysis: {}, resume: {}, history: "nope", tracking: 7, origin: "?" });
    expect(damaged).toMatchObject({ origin: "tailored", history: [], tracking: { appliedOn: null } });
  });

  it("count as sent, but claim no date they do not have", () => {
    const sent = old("applied");
    // The last edit is not the day it was sent.
    expect(appliedDay(sent)).toBeNull();
    expect(quietDays(sent, NOW)).toBeNull();
    expect(isQuiet(sent, NOW)).toBe(false);
    expect(stageReached(sent)).toBe(1);
    expect(stageReached(old("rejected"))).toBe(1);
    expect(timelineOf(sent)).toEqual([{ at: ago(60), status: "draft", note: "" }]);
    const s = summarize([sent, old("interview"), old("rejected"), old("draft")], NOW);
    expect(s).toMatchObject({ sent: 3, unsent: 1, waiting: 1, interviews: 1, closed: 1, quiet: 0, replied: 2, medianReplyDays: null });
    // Without dates they are in no week of the chart.
    expect(weeklyActivity([sent], NOW, 4).every((w) => w.sent === 0)).toBe(true);
  });
});

describe("the figures", () => {
  const apps = [
    app("draft", null),
    app("ready", null, [["ready", 0]]),
    app("today", 0),
    app("waiting", 6),
    app("quiet", 16),
    app("screen", 20, [["screening", 15]]),
    app("screen-quiet", 40, [["screening", 30]]),
    app("interview", 30, [["screening", 26], ["interview", 12]]),
    app("offer", 45, [["screening", 41], ["interview", 30], ["offer", 4]]),
    app("accepted", 80, [["interview", 70], ["offer", 60], ["accepted", 55]]),
    app("rejected", 33, [["rejected", 21]]),
    app("late-no", 60, [["screening", 50], ["interview", 40], ["rejected", 30]]),
    app("withdrawn", 25, [["withdrawn", 20]]),
  ];

  it("never counts a draft or a ready one as sent", () => {
    const s = summarize(apps, NOW);
    expect(s.sent).toBe(11);
    expect(s.unsent).toBe(2);
    expect(s.byStatus).toMatchObject({ draft: 1, ready: 1, applied: 3, screening: 2, interview: 1, offer: 1, accepted: 1, rejected: 2, withdrawn: 1 });
  });

  it("sorts the sent ones into waiting, interviews, offers and closed", () => {
    expect(summarize(apps, NOW)).toMatchObject({ waiting: 5, interviews: 1, offers: 2, closed: 3, open: 7 });
  });

  it("calls an application quiet after two weeks without news, only while it waits", () => {
    expect(isQuiet(apps[3], NOW)).toBe(false); // 6 days
    expect(isQuiet(apps[4], NOW)).toBe(true); // applied 16 days ago
    expect(isQuiet(apps[5], NOW)).toBe(true); // screening, last news 15 days ago
    expect(isQuiet(apps[7], NOW)).toBe(false); // an interview is not "waiting to hear"
    expect(isQuiet(apps[10], NOW)).toBe(false); // closed
    expect(summarize(apps, NOW).quiet).toBe(3);
    expect(quietDays(apps[4], NOW)).toBe(16);
  });

  it("counts an answer from the employer, not the user's own withdrawal", () => {
    const s = summarize(apps, NOW);
    // screen, screen-quiet, interview, offer, accepted, rejected, late-no.
    expect(s.replied).toBe(7);
    expect(s.replyRate).toBeCloseTo(7 / 11);
    expect(firstReply(apps[12])).toBeNull();
    expect(firstReply(apps[10])).toEqual({ day: dayOf(ago(21)), afterDays: 12 });
    // Days to the first answer: 5, 10, 4, 4, 10, 12, 10.
    expect(s.medianReplyDays).toBe(10);
    expect(summarize([], NOW)).toMatchObject({ sent: 0, replyRate: null, medianReplyDays: null });
  });

  it("counts how far each sent application got, endings included", () => {
    expect(funnel(apps).map((f) => [f.key, f.count])).toEqual([
      ["applied", 11],
      ["screening", 6],
      ["interview", 4],
      ["offer", 2],
    ]);
    expect(funnel(apps)[1].share).toBeCloseTo(6 / 11);
    expect(funnel([]).every((f) => f.count === 0 && f.share === 0)).toBe(true);
    // Rejected after an interview: it still got as far as the interview.
    expect(stageReached(apps[11])).toBe(3);
  });

  it("puts sent applications and first answers into weeks that start on Monday", () => {
    const weeks = weeklyActivity(apps, NOW, 12);
    expect(weeks).toHaveLength(12);
    expect(weeks.at(-1)?.weekStart).toBe("2026-12-14");
    expect(new Date(2026, 11, 14).getDay()).toBe(1);
    // This week: sent today. Last week (7–13 Dec): sent 6 days ago; answers 4 days ago.
    expect(weeks.at(-1)).toMatchObject({ sent: 1, replies: 0 });
    expect(weeks.at(-2)).toMatchObject({ sent: 1 });
    // Twelve weeks reach back to Monday 28 September: the one sent 80 days ago (27 September) is before that.
    expect(weeks[0].weekStart).toBe("2026-09-28");
    expect(weeks.reduce((n, w) => n + w.sent, 0)).toBe(10);
    expect(weeks.reduce((n, w) => n + w.replies, 0)).toBe(7);
  });

  it("groups by where the posting was found", () => {
    const rows = bySource([
      app("a", 9, [["interview", 2]], { tracking: { source: "LinkedIn" } }),
      app("b", 8, [], { tracking: { source: "LinkedIn" } }),
      app("c", 7, [["rejected", 1]], { tracking: { source: "Referral" } }),
      app("d", 6),
      app("e", null, [], { tracking: { source: "LinkedIn" } }),
    ]);
    expect(rows).toEqual([
      { source: "LinkedIn", sent: 2, replied: 1, interviews: 1 },
      { source: "Not noted", sent: 1, replied: 0, interviews: 0 },
      { source: "Referral", sent: 1, replied: 1, interviews: 0 },
    ]);
  });

  it("lists what needs doing, most urgent first", () => {
    const due = dueItems(
      [
        app("soon", 5, [], { tracking: { nextStep: "Send references", nextStepOn: "2026-12-18" } }),
        app("late", 5, [], { tracking: { nextStep: "Call the recruiter", nextStepOn: "2026-12-14" } }),
        app("far", 5, [], { tracking: { nextStep: "Later", nextStepOn: "2027-01-20" } }),
        app("quiet", 20),
        app("closed", 20, [["rejected", 1]], { tracking: { nextStep: "Nothing", nextStepOn: "2026-12-16" } }),
      ],
      NOW,
    );
    expect(due.map((d) => [d.appId, d.kind, d.inDays])).toEqual([
      ["late", "next-step", -2],
      ["quiet", "follow-up", 0],
      ["soon", "next-step", 2],
    ]);
    expect(due[1].text).toBe("Follow up with Company quiet: no news for 20 days");
  });

  it("counts whole days between two days", () => {
    expect(daysBetween("2026-12-01", "2026-12-16")).toBe(15);
    expect(daysBetween("2026-12-16", "2026-12-01")).toBe(-15);
    // Across the change to summer time, a day is still a day.
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(dayOf("not a date")).toBe("");
  });
});

describe("logging an application sent elsewhere", () => {
  it("makes a tracked application with no documents, dated from the day applied", () => {
    const logged = loggedApplication({ company: " Acme Tools ", title: "Analyst", status: "interview", appliedOn: "2026-12-01", source: "Referral", url: "https://example.com/job" }, "log-1", ago(0));
    expect(logged).toMatchObject({ id: "log-1", origin: "logged", status: "interview", analysis: { company: "Acme Tools", title: "Analyst" }, tracking: { appliedOn: "2026-12-01", source: "Referral" } });
    expect(logged.history.map((h) => h.status)).toEqual(["applied", "interview"]);
    expect(dayOf(logged.history[0].at)).toBe("2026-12-01");
    expect(firstReply(logged)).toEqual({ day: dayOf(ago(0)), afterDays: 15 });
    // Not sent yet: no day applied.
    expect(loggedApplication({ company: "Acme", title: "Analyst", status: "draft", appliedOn: "2026-12-01" }, "log-2", ago(0)).tracking.appliedOn).toBeNull();
  });
});

describe("the sample applications", () => {
  it("are the same for the same day, valid, and marked as samples by their ids", () => {
    const a = sampleApplications(NOW);
    expect(a).toEqual(sampleApplications(NOW));
    expect(a.every((s) => s.id.startsWith("sample-") && applicationSchema.safeParse(s).success)).toBe(true);
    const s = summarize(a, NOW);
    expect(s.sent).toBe(24);
    expect(s.unsent).toBe(2);
    expect(s.offers).toBe(1);
    expect(s.interviews).toBe(3);
    expect(s.quiet).toBeGreaterThan(0);
    expect(funnel(a)[0].count).toBe(24);
  });
});

describe("looking back", () => {
  const moved = app("moved", 40, [["screening", 30], ["interview", 12]]);
  const at = (daysAgo: number) => Date.parse(ago(daysAgo, 23));

  it("gives the status an application had on a past day", () => {
    expect(statusAt(moved, at(45), NOW)).toBeNull();
    expect(statusAt(moved, at(35), NOW)).toBe("applied");
    expect(statusAt(moved, at(20), NOW)).toBe("screening");
    expect(statusAt(moved, at(5), NOW)).toBe("interview");
    expect(statusAt(moved, NOW, NOW)).toBe("interview");
  });

  it("never shows an unsent one, and shows an undated one only today", () => {
    expect(statusAt(app("draft", null), NOW, NOW)).toBeNull();
    const old = applicationSchema.parse({ id: "old", createdAt: ago(90), updatedAt: ago(3), status: "interview", job: {}, analysis: {}, resume: {} });
    expect(statusAt(old, at(10), NOW)).toBeNull();
    expect(statusAt(old, NOW, NOW)).toBe("interview");
  });
});

describe("the analysis in words", () => {
  it("says so when nothing was sent", () => {
    expect(insights([app("draft", null)], NOW)).toHaveLength(1);
    expect(insights([], NOW)[0]).toMatch(/Nothing is marked as sent/);
  });

  it("reads the sample figures out without inventing any", () => {
    const sample = sampleApplications(NOW);
    const s = summarize(sample, NOW);
    const lines = insights(sample, NOW);
    expect(lines[0]).toBe(`24 applications sent. ${s.replied} employers have answered: ${Math.round((s.replied / 24) * 100)}%.`);
    expect(lines.some((l) => l.startsWith("An answer takes a median of"))).toBe(true);
    expect(lines.some((l) => /reached an interview/.test(l))).toBe(true);
    expect(lines.some((l) => l.includes(`${s.quiet} applications have had no news for 14 days or more`))).toBe(true);
    expect(lines.at(-1)).toMatch(/^\d+ sent in the last four weeks, \d+ in the four before\.$/);
  });

  it("uses the singular for one", () => {
    expect(insights([app("one", 3, [["screening", 1]])], NOW)[0]).toBe("1 application sent. 1 employer has answered: 100%.");
  });
});
