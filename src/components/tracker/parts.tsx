"use client";

/**
 * The parts of the tracker every look shares: the charts, the list, the panel
 * that edits one application and the form that logs one. They carry structure
 * and behaviour only. Colour, type and shape come from the look, through the
 * `--tk-*` custom properties (see tracker.css).
 */
import Link from "next/link";
import { Dialog } from "radix-ui";
import { useId, useMemo, useState, type FormEvent, type ReactNode } from "react";
import { dayOf, isOpen, isSent, STATUS_LABEL, timelineOf } from "@/lib/tracker";
import { APPLICATION_STATUSES, type ApplicationStatus } from "@/lib/types";
import { percent, relativeDays, shortDay, type TrackerModel, type TrackerRow } from "./use-tracker";

/* ---------------- weekly activity ---------------- */

/** Applications sent and first answers, week by week. Two thin bars per week on one scale, with a table view. */
export function WeeklyChart({ model, className = "" }: { model: TrackerModel; className?: string }) {
  const [asTable, setAsTable] = useState(false);
  const { weeks, now } = model;
  const max = Math.max(1, ...weeks.map((w) => Math.max(w.sent, w.replies)));
  // A round top for the scale, so the gridlines are whole numbers.
  const top = max <= 4 ? 4 : Math.ceil(max / 2) * 2;
  const total = weeks.reduce((n, w) => n + w.sent, 0);
  return (
    <figure className={`tk-chart ${className}`}>
      <div className="tk-chart-head">
        <ul className="tk-legend" aria-label="Legend">
          <li>
            <span className="tk-key tk-key-sent" aria-hidden="true" /> Sent
          </li>
          <li>
            <span className="tk-key tk-key-reply" aria-hidden="true" /> First answer
          </li>
        </ul>
        <button type="button" className="tk-link" aria-pressed={asTable} onClick={() => setAsTable((v) => !v)}>
          {asTable ? "Show chart" : "Show as table"}
        </button>
      </div>
      {asTable ? (
        <div className="tk-table-wrap">
          <table className="tk-table">
            <thead>
              <tr>
                <th scope="col">Week of</th>
                <th scope="col" className="tk-num">Sent</th>
                <th scope="col" className="tk-num">First answers</th>
              </tr>
            </thead>
            <tbody>
              {weeks.map((w) => (
                <tr key={w.weekStart}>
                  <th scope="row">{shortDay(w.weekStart, now)}</th>
                  <td className="tk-num">{w.sent}</td>
                  <td className="tk-num">{w.replies}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="tk-weeks" data-grow-group role="img" aria-label={`Applications sent and first answers per week over the last ${weeks.length} weeks. ${total} sent in all.`}>
          <div className="tk-weeks-scale" aria-hidden="true">
            <span>{top}</span>
            <span>{top / 2}</span>
            <span>0</span>
          </div>
          <div className="tk-weeks-plot">
            {weeks.map((w, i) => (
              <div key={w.weekStart} className="tk-week" tabIndex={0}>
                <div className="tk-week-bars">
                  <span className="tk-bar tk-bar-sent" data-grow="y" data-delay={i * 0.04} style={{ height: `${(w.sent / top) * 100}%` }} />
                  <span className="tk-bar tk-bar-reply" data-grow="y" data-delay={i * 0.04 + 0.08} style={{ height: `${(w.replies / top) * 100}%` }} />
                </div>
                <span className="tk-week-label" aria-hidden="true">
                  {i % 2 === (weeks.length - 1) % 2 ? shortDay(w.weekStart, now) : ""}
                </span>
                <span className="tk-tip" role="tooltip">
                  <strong>Week of {shortDay(w.weekStart, now)}</strong>
                  <span>{w.sent} sent</span>
                  <span>
                    {w.replies} first {w.replies === 1 ? "answer" : "answers"}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </figure>
  );
}

/* ---------------- funnel ---------------- */

/** How many sent applications got at least as far as each stage. One bar each, labelled with the count and the share. */
export function FunnelChart({ model, className = "" }: { model: TrackerModel; className?: string }) {
  return (
    <ol className={`tk-funnel ${className}`} data-grow-group>
      {model.funnel.map((step, i) => (
        <li key={step.key} className="tk-funnel-row" data-stage={i + 1}>
          <span className="tk-funnel-label">{step.label}</span>
          <span className="tk-funnel-track">
            <span className="tk-funnel-bar" data-grow="x" data-delay={i * 0.1} style={{ width: `${Math.max(step.share * 100, step.count ? 1.5 : 0)}%` }} />
          </span>
          <span className="tk-funnel-value">
            <strong>{step.count}</strong>
            <span>{i === 0 ? "sent" : percent(step.share)}</span>
          </span>
        </li>
      ))}
    </ol>
  );
}

/* ---------------- where they came from ---------------- */

export function SourceTable({ model, className = "" }: { model: TrackerModel; className?: string }) {
  if (model.sources.length === 0) return <p className="tk-empty">Nothing sent yet, so there is nothing to compare.</p>;
  const most = Math.max(...model.sources.map((s) => s.sent));
  return (
    <div className={`tk-table-wrap ${className}`}>
      <table className="tk-table tk-sources" data-grow-group>
        <thead>
          <tr>
            <th scope="col">Found through</th>
            <th scope="col">Sent</th>
            <th scope="col" className="tk-num">Answered</th>
            <th scope="col" className="tk-num">Interviews</th>
          </tr>
        </thead>
        <tbody>
          {model.sources.map((s, i) => (
            <tr key={s.source}>
              <th scope="row">{s.source}</th>
              <td>
                <span className="tk-inline">
                  <span className="tk-inline-bar" data-grow="x" data-delay={i * 0.06} style={{ width: `${(s.sent / most) * 100}%` }} />
                  <span className="tk-inline-value">{s.sent}</span>
                </span>
              </td>
              <td className="tk-num">
                {s.replied} <span className="tk-dim">({percent(s.sent ? s.replied / s.sent : null)})</span>
              </td>
              <td className="tk-num">{s.interviews}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/* ---------------- what needs doing ---------------- */

export function DueList({ model, className = "", empty = "Nothing is due this week." }: { model: TrackerModel; className?: string; empty?: string }) {
  if (model.due.length === 0) return <p className="tk-empty">{empty}</p>;
  return (
    <ul className={`tk-due ${className}`}>
      {model.due.map((item) => (
        <li key={`${item.appId}-${item.kind}`}>
          <button type="button" className="tk-due-item" data-late={item.inDays < 0 || undefined} onClick={() => model.select(item.appId)}>
            <span className="tk-due-when">{item.kind === "follow-up" ? "Now" : relativeDays(item.inDays)}</span>
            <span className="tk-due-text">{item.text}</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/* ---------------- the list ---------------- */

const FILTERS = [
  { id: "all", label: "All", test: () => true },
  { id: "open", label: "In play", test: (r: TrackerRow) => isOpen(r.status) },
  { id: "waiting", label: "Waiting to hear", test: (r: TrackerRow) => r.status === "applied" || r.status === "screening" },
  { id: "quiet", label: "Gone quiet", test: (r: TrackerRow) => r.quiet },
  { id: "interview", label: "Interviews", test: (r: TrackerRow) => r.status === "interview" },
  { id: "offer", label: "Offers", test: (r: TrackerRow) => r.status === "offer" || r.status === "accepted" },
  { id: "closed", label: "Closed", test: (r: TrackerRow) => r.status === "rejected" || r.status === "withdrawn" },
  { id: "unsent", label: "Not sent yet", test: (r: TrackerRow) => !isSent(r.status) },
] as const;
type FilterId = (typeof FILTERS)[number]["id"];

type SortKey = "applied" | "company" | "status" | "quiet" | "score";
const STATUS_ORDER = new Map(APPLICATION_STATUSES.map((s, i) => [s, i]));

function compare(a: TrackerRow, b: TrackerRow, key: SortKey): number {
  switch (key) {
    case "company":
      return a.company.localeCompare(b.company);
    case "status":
      return (STATUS_ORDER.get(b.status) ?? 0) - (STATUS_ORDER.get(a.status) ?? 0);
    case "quiet":
      return (b.quietDays ?? -1) - (a.quietDays ?? -1);
    case "score":
      return (b.score ?? -1) - (a.score ?? -1);
    default:
      // Newest first; ones without a date last.
      return (b.appliedOn ?? "").localeCompare(a.appliedOn ?? "");
  }
}

/** Every application, with filters, search and sorting. A row opens the application's panel. */
export function Catalogue({ model, className = "", status }: { model: TrackerModel; className?: string; status?: (row: TrackerRow) => ReactNode }) {
  const [filter, setFilter] = useState<FilterId>("all");
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortKey>("applied");
  const searchId = useId();
  const counts = useMemo(() => new Map(FILTERS.map((f) => [f.id, model.rows.filter(f.test).length])), [model.rows]);
  const shown = useMemo(() => {
    const test = FILTERS.find((f) => f.id === filter)?.test ?? (() => true);
    const q = query.trim().toLowerCase();
    return model.rows
      .filter((r) => test(r) && (!q || `${r.company} ${r.role} ${r.location} ${r.app.tracking.source}`.toLowerCase().includes(q)))
      .sort((a, b) => compare(a, b, sort));
  }, [model.rows, filter, query, sort]);

  const head = (key: SortKey, label: string, numeric = false) => (
    <th scope="col" className={numeric ? "tk-num" : undefined} aria-sort={sort === key ? (key === "company" ? "ascending" : "descending") : undefined}>
      <button type="button" className="tk-sort" data-active={sort === key || undefined} onClick={() => setSort(key)}>
        {label}
      </button>
    </th>
  );

  return (
    <div className={`tk-catalogue ${className}`}>
      <div className="tk-catalogue-tools">
        <div className="tk-filters" role="group" aria-label="Show">
          {FILTERS.filter((f) => f.id === "all" || counts.get(f.id)).map((f) => (
            <button key={f.id} type="button" className="tk-filter" aria-pressed={filter === f.id} onClick={() => setFilter(f.id)}>
              {f.label} <span className="tk-filter-count">{counts.get(f.id)}</span>
            </button>
          ))}
        </div>
        <label className="tk-search" htmlFor={searchId}>
          <span className="tk-visually-hidden">Search applications</span>
          <input id={searchId} type="search" placeholder="Search company, role or source" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
      </div>
      {shown.length === 0 ? (
        <p className="tk-empty">{model.rows.length === 0 ? "No applications yet. Log one you have sent, or tailor a new one." : "No application matches. Clear the search or pick another filter."}</p>
      ) : (
        <div className="tk-table-wrap">
          <table className="tk-table tk-list">
            <thead>
              <tr>
                {head("company", "Company and role")}
                {head("status", "Status")}
                {head("applied", "Applied")}
                {head("quiet", "Last news", true)}
                <th scope="col">Next step</th>
                {head("score", "Match", true)}
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} data-status={r.status} data-quiet={r.quiet || undefined} data-selected={model.selected?.id === r.id || undefined}>
                  <th scope="row">
                    <button type="button" className="tk-row-open" onClick={() => model.select(r.id)}>
                      <span className="tk-row-company">{r.company}</span>
                      <span className="tk-row-role">{r.role}</span>
                    </button>
                  </th>
                  <td>{status ? status(r) : <StatusTag row={r} />}</td>
                  <td className="tk-data">{r.appliedOn ? shortDay(r.appliedOn, model.now) : <span className="tk-dim">{isSent(r.status) ? "Not noted" : "–"}</span>}</td>
                  <td className="tk-num tk-data">{r.quietDays === null || !isSent(r.status) ? <span className="tk-dim">–</span> : r.quietDays === 0 ? "today" : `${r.quietDays} d`}</td>
                  <td className="tk-next">
                    {r.app.tracking.nextStep || r.app.tracking.nextStepOn ? (
                      <>
                        {r.app.tracking.nextStep || "Next step"}
                        {r.app.tracking.nextStepOn ? <span className="tk-dim"> · {shortDay(r.app.tracking.nextStepOn, model.now)}</span> : null}
                      </>
                    ) : (
                      <span className="tk-dim">–</span>
                    )}
                  </td>
                  <td className="tk-num tk-data">{r.score === null ? <span className="tk-dim">–</span> : r.score}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The status as a labelled tag: the stage's colour as a mark beside the words, never colour alone. */
export function StatusTag({ row }: { row: TrackerRow }) {
  return (
    <span className="tk-status" data-status={row.status} data-quiet={row.quiet || undefined}>
      <span className="tk-status-mark" aria-hidden="true" />
      {row.statusLabel}
      {row.quiet ? <span className="tk-status-note"> · quiet</span> : null}
    </span>
  );
}

/* ---------------- one application ---------------- */

/** The panel for one application: its status, its dates, the next step, notes and history. */
/**
 * Where the panels are mounted: an element inside the look, so they take its
 * colours and type. Without one they would land on the page body, outside it.
 */
export type PanelHost = HTMLElement | null;

export function DetailPanel({ model, host }: { model: TrackerModel; host: PanelHost }) {
  const row = model.selected;
  return (
    <Dialog.Root open={!!row} onOpenChange={(open) => !open && model.select(null)}>
      <Dialog.Portal container={host}>
        <Dialog.Overlay className="tk-overlay" />
        <Dialog.Content className="tk-panel" aria-describedby={undefined}>
          {row ? <DetailBody key={row.id} model={model} row={row} /> : <Dialog.Title className="tk-visually-hidden">Application</Dialog.Title>}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

function DetailBody({ model, row }: { model: TrackerModel; row: TrackerRow }) {
  const { app } = row;
  const [confirming, setConfirming] = useState(false);
  const locked = model.readOnly;
  const field = useId();
  const timeline = timelineOf(app);
  return (
    <>
      <header className="tk-panel-head">
        <div>
          <Dialog.Title className="tk-panel-title">{row.company}</Dialog.Title>
          <p className="tk-panel-sub">
            {row.role}
            {row.location ? ` · ${row.location}` : ""}
          </p>
        </div>
        <Dialog.Close className="tk-close" aria-label="Close">
          <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
            <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
          </svg>
        </Dialog.Close>
      </header>

      <div className="tk-panel-body">
        {locked ? <p className="tk-note">This is a sample, so it cannot be changed. Switch to your own applications to edit.</p> : null}

        <fieldset className="tk-steps" disabled={locked}>
          <legend>Status</legend>
          <div className="tk-step-grid">
            {APPLICATION_STATUSES.map((s) => (
              <button key={s} type="button" className="tk-step" data-status={s} aria-pressed={app.status === s} onClick={() => model.setStatus(app.id, s)}>
                <span className="tk-status-mark" aria-hidden="true" />
                {STATUS_LABEL[s]}
              </button>
            ))}
          </div>
        </fieldset>

        <fieldset className="tk-fields" disabled={locked}>
          <legend className="tk-visually-hidden">Details</legend>
          <label htmlFor={`${field}-applied`}>
            <span>Applied on</span>
            <input id={`${field}-applied`} type="date" value={app.tracking.appliedOn ?? ""} max={dayOf(model.now)} onChange={(e) => model.setTracking(app.id, { appliedOn: e.target.value || null })} />
          </label>
          <label htmlFor={`${field}-source`}>
            <span>Found through</span>
            <input id={`${field}-source`} type="text" list={`${field}-sources`} placeholder="LinkedIn, referral, company site" value={app.tracking.source} onChange={(e) => model.setTracking(app.id, { source: e.target.value })} />
            <datalist id={`${field}-sources`}>
              {["LinkedIn", "Referral", "Company site", "Job board", "Recruiter", ...model.sources.map((s) => s.source)].filter((s, i, all) => s !== "Not noted" && all.indexOf(s) === i).map((s) => (
                <option key={s} value={s} />
              ))}
            </datalist>
          </label>
          <label htmlFor={`${field}-contact`}>
            <span>Contact</span>
            <input id={`${field}-contact`} type="text" placeholder="Name, role, how to reach them" value={app.tracking.contact} onChange={(e) => model.setTracking(app.id, { contact: e.target.value })} />
          </label>
          <label htmlFor={`${field}-salary`}>
            <span>Pay</span>
            <input id={`${field}-salary`} type="text" placeholder="As the posting or the recruiter put it" value={app.tracking.salary} onChange={(e) => model.setTracking(app.id, { salary: e.target.value })} />
          </label>
          <label htmlFor={`${field}-next`} className="tk-wide">
            <span>Next step</span>
            <input id={`${field}-next`} type="text" placeholder="Follow up, prepare, send references" value={app.tracking.nextStep} onChange={(e) => model.setTracking(app.id, { nextStep: e.target.value })} />
          </label>
          <label htmlFor={`${field}-next-on`}>
            <span>Do it by</span>
            <input id={`${field}-next-on`} type="date" value={app.tracking.nextStepOn ?? ""} onChange={(e) => model.setTracking(app.id, { nextStepOn: e.target.value || null })} />
          </label>
          <label htmlFor={`${field}-notes`} className="tk-wide">
            <span>Notes</span>
            <textarea id={`${field}-notes`} rows={4} value={app.notes} onChange={(e) => model.setNotes(app.id, e.target.value)} />
          </label>
        </fieldset>

        <section className="tk-history" aria-label="History">
          <h3>History</h3>
          <ol>
            {[...timeline].reverse().map((h, i) => (
              <li key={`${h.at}-${i}`} data-status={h.status}>
                <span className="tk-status-mark" aria-hidden="true" />
                <span className="tk-history-what">{STATUS_LABEL[h.status]}</span>
                <time dateTime={h.at}>{shortDay(dayOf(h.at), model.now)}</time>
              </li>
            ))}
          </ol>
          {app.history.length === 0 && isSent(app.status) ? <p className="tk-dim">Saved before the tracker kept dates. Set the day applied above and it will be used in the figures.</p> : null}
        </section>

        {app.job.url ? (
          <p>
            <a className="tk-link" href={app.job.url} target="_blank" rel="noreferrer noopener">
              Open the posting
            </a>
          </p>
        ) : null}
        {!locked && app.origin === "tailored" ? (
          <p>
            <Link className="tk-link" href={`/applications/${app.id}`}>
              Open the tailored CV and letter
            </Link>
          </p>
        ) : null}

        {locked ? null : (
          <div className="tk-danger">
            {confirming ? (
              <>
                <span>Delete this application and its documents? This cannot be undone.</span>
                <button type="button" className="tk-button tk-button-danger" onClick={() => model.remove(app.id)}>
                  Delete it
                </button>
                <button type="button" className="tk-button" onClick={() => setConfirming(false)}>
                  Keep it
                </button>
              </>
            ) : (
              <button type="button" className="tk-link tk-link-danger" onClick={() => setConfirming(true)}>
                Delete this application
              </button>
            )}
          </div>
        )}
      </div>
    </>
  );
}

/* ---------------- logging one sent elsewhere ---------------- */

const LOG_STATUSES: ApplicationStatus[] = ["applied", "screening", "interview", "offer", "rejected", "ready"];

/** The form for an application sent outside this app: enough to track it, no documents. */
export function LogDialog({ model, open, onOpenChange, host }: { model: TrackerModel; open: boolean; onOpenChange(open: boolean): void; host: PanelHost }) {
  const today = dayOf(model.now);
  const id = useId();
  const [error, setError] = useState("");
  const submit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const text = (name: string) => String(form.get(name) ?? "").trim();
    if (!text("company") || !text("title")) {
      setError("Add the company and the role, so you can find it again.");
      return;
    }
    const newId = model.log({
      company: text("company"),
      title: text("title"),
      status: (text("status") || "applied") as ApplicationStatus,
      appliedOn: text("appliedOn") || null,
      source: text("source"),
      url: text("url"),
      location: text("location"),
    });
    setError("");
    onOpenChange(false);
    model.select(newId);
  };
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal container={host}>
        <Dialog.Overlay className="tk-overlay" />
        <Dialog.Content className="tk-panel tk-panel-form">
          <header className="tk-panel-head">
            <div>
              <Dialog.Title className="tk-panel-title">Log an application</Dialog.Title>
              <Dialog.Description className="tk-panel-sub">For one you sent outside Applicable. It is tracked like the rest, without a CV or letter.</Dialog.Description>
            </div>
            <Dialog.Close className="tk-close" aria-label="Close">
              <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
                <path d="M3 3l10 10M13 3L3 13" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" />
              </svg>
            </Dialog.Close>
          </header>
          <form className="tk-panel-body" onSubmit={submit} noValidate>
            <div className="tk-fields">
              <label htmlFor={`${id}-company`}>
                <span>Company</span>
                <input id={`${id}-company`} name="company" type="text" autoComplete="off" required />
              </label>
              <label htmlFor={`${id}-title`}>
                <span>Role</span>
                <input id={`${id}-title`} name="title" type="text" autoComplete="off" required />
              </label>
              <label htmlFor={`${id}-status`}>
                <span>Status</span>
                <select id={`${id}-status`} name="status" defaultValue="applied">
                  {LOG_STATUSES.map((s) => (
                    <option key={s} value={s}>
                      {STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </label>
              <label htmlFor={`${id}-applied`}>
                <span>Applied on</span>
                <input id={`${id}-applied`} name="appliedOn" type="date" defaultValue={today} max={today} />
              </label>
              <label htmlFor={`${id}-source`}>
                <span>Found through</span>
                <input id={`${id}-source`} name="source" type="text" placeholder="LinkedIn, referral, company site" />
              </label>
              <label htmlFor={`${id}-location`}>
                <span>Place</span>
                <input id={`${id}-location`} name="location" type="text" placeholder="City, or remote" />
              </label>
              <label htmlFor={`${id}-url`} className="tk-wide">
                <span>Link to the posting</span>
                <input id={`${id}-url`} name="url" type="url" placeholder="https://" />
              </label>
            </div>
            {error ? (
              <p className="tk-error" role="alert">
                {error}
              </p>
            ) : null}
            <div className="tk-form-actions">
              <button type="submit" className="tk-button tk-button-primary">
                Add to the tracker
              </button>
              <Dialog.Close className="tk-button">Cancel</Dialog.Close>
            </div>
          </form>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

/* ---------------- sample or own data ---------------- */

/** Says when the screen shows made-up applications, and switches between those and the user's own. */
export function DataSwitch({ model, className = "" }: { model: TrackerModel; className?: string }) {
  return (
    <div className={`tk-data-switch ${className}`} role="group" aria-label="What is shown">
      <button type="button" aria-pressed={model.data === "mine"} onClick={() => model.setData("mine")}>
        Yours <span className="tk-filter-count">{model.ownCount}</span>
      </button>
      <button type="button" aria-pressed={model.data === "sample"} onClick={() => model.setData("sample")}>
        Sample
      </button>
    </div>
  );
}
