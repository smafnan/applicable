"use client";

import { useCallback, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import { dayOf, isSent } from "@/lib/tracker";
import type { ApplicationStatus } from "@/lib/types";
import { sharedReveals, useMotion } from "../../motion";
import { StatusTag } from "../../parts";
import { relativeDays, shortDay, type TrackerModel, type TrackerRow } from "../../use-tracker";
import { DataTools, LookNav, Sections, type LookProps } from "../shared";
import "./nightline.css";

/*
 * Night Line: the search drawn as a night-service map. Every application is a
 * train. The main line runs Applied, Screening, Interview, Offer; a dashed line
 * above it holds the ones gone quiet, and a grey line below takes the ones that
 * ended. Scrolling rides the line stop by stop and the board lists who is there.
 */

const W = 910;
const H = 492;
/** The height of each line on the map. */
const MAIN = 262;
const QUIET = 92;
const ENDED = 432;
const DEPOT = 44;
/** Where the quiet line and the ended line leave the main line. */
const FORK = 90;
const RISE = MAIN - QUIET;

type StopKey = "applied" | "screening" | "interview" | "offer";
const STOPS: ReadonlyArray<{ key: StopKey; label: string; x: number }> = [
  { key: "applied", label: "Applied", x: 400 },
  { key: "screening", label: "Screening", x: 580 },
  { key: "interview", label: "Interview", x: 740 },
  { key: "offer", label: "Offer", x: 868 },
];
const STOP_OF: Partial<Record<ApplicationStatus, number>> = { applied: 0, screening: 1, interview: 2, offer: 3, accepted: 3 };

type LineKey = "main" | "quiet" | "ended";
const LINE_Y: Record<LineKey, number> = { main: MAIN, quiet: QUIET, ended: ENDED };
const YARD_SHOWN = 5;

interface Train {
  row: TrackerRow;
  /** "yard": written, not sent yet. */
  line: LineKey | "yard";
  /** The stop it waits at, 0 to 3; -1 in the yard. */
  stop: number;
  x: number;
  y: number;
  w: number;
  due: boolean;
  /** Accepted: it reached the end of the line and is no longer moving. */
  won: boolean;
}

interface Network {
  trains: Train[];
  /** How many wait at each stop, line by line. */
  counts: Record<LineKey, number[]>;
  /** Accepted offers: they wait at Offer but are not counted as moving. */
  won: number;
  /** Unsent ones that did not fit in the yard. */
  yardMore: number;
}

function placeOf(row: TrackerRow): { line: Train["line"]; stop: number } {
  if (!isSent(row.status)) return { line: "yard", stop: -1 };
  if (row.status === "rejected" || row.status === "withdrawn") return { line: "ended", stop: Math.min(3, Math.max(0, row.stage - 1)) };
  if (row.quiet) return { line: "quiet", stop: row.status === "screening" ? 1 : 0 };
  return { line: "main", stop: STOP_OF[row.status] ?? 0 };
}

/** Trains queue on the track behind their stop, the one that has waited longest at the front. */
function buildNetwork(rows: readonly TrackerRow[], dueIds: ReadonlySet<string>): Network {
  const counts: Record<LineKey, number[]> = { main: [0, 0, 0, 0], quiet: [0, 0, 0, 0], ended: [0, 0, 0, 0] };
  const queues = new Map<string, TrackerRow[]>();
  const yard: TrackerRow[] = [];
  let won = 0;
  const ordered = [...rows].sort((a, b) => (a.appliedOn ?? "").localeCompare(b.appliedOn ?? "") || a.id.localeCompare(b.id));
  for (const row of ordered) {
    const { line, stop } = placeOf(row);
    if (line === "yard") {
      yard.push(row);
      continue;
    }
    if (row.status === "accepted") won += 1;
    else counts[line][stop] += 1;
    const key = `${line}:${stop}`;
    queues.set(key, [...(queues.get(key) ?? []), row]);
  }
  const trains: Train[] = [];
  for (const [key, list] of queues) {
    const [line, at] = key.split(":") as [LineKey, string];
    const stop = Number(at);
    const first = STOPS[stop].x - 36;
    const start = stop > 0 ? STOPS[stop - 1].x + 30 : line === "main" ? FORK + 18 : FORK + RISE + 12;
    const step = list.length > 1 ? Math.min(25, (first - start) / (list.length - 1)) : 0;
    const w = list.length > 1 ? Math.max(7, Math.min(19, step - 5)) : 19;
    list.forEach((row, i) => trains.push({ row, line, stop, x: first - i * step, y: LINE_Y[line], w, due: dueIds.has(row.id), won: row.status === "accepted" }));
  }
  yard.slice(0, YARD_SHOWN).forEach((row, i) => trains.push({ row, line: "yard", stop: -1, x: DEPOT, y: MAIN - 32 - i * 18, w: 19, due: dueIds.has(row.id), won: false }));
  return { trains, counts, won, yardMore: Math.max(0, yard.length - YARD_SHOWN) };
}

const sum = (list: readonly number[]) => list.reduce((total, n) => total + n, 0);
const pad = (n: number) => String(n).padStart(2, "0");
const pct = (value: number, of: number) => `${((value / of) * 100).toFixed(2)}%`;

function remarkOf(train: Train): string {
  const { row } = train;
  if (train.line === "ended" || train.won) return row.statusLabel;
  if (row.quietDays === null) return "";
  if (train.line === "quiet") return `quiet ${row.quietDays} d`;
  return row.quietDays === 0 ? "news today" : `news ${row.quietDays} d ago`;
}

function onEnter(event: KeyboardEvent, act: () => void) {
  if (event.key === "Enter" || event.key === " ") {
    event.preventDefault();
    act();
  }
}

/* ---------------- the map ---------------- */

function StopMark({ x, line, n }: { x: number; line: LineKey; n: number }) {
  return (
    <g className="nl-stop" data-line={line} data-empty={n === 0 || undefined}>
      <circle cx={x} cy={LINE_Y[line]} r={n ? 15 : 7} />
      {n ? (
        <text x={x} y={LINE_Y[line]} dy="0.36em" textAnchor="middle">
          {n}
        </text>
      ) : null}
    </g>
  );
}

function LineMap({ model, net, stop, choose }: { model: TrackerModel; net: Network; stop: number; choose(stop: number): void }) {
  const { now } = model;
  const [focus, setFocus] = useState<string | null>(null);
  const active = net.trains.find((t) => t.row.id === focus) ?? null;
  const unsent = model.summary.unsent;
  const at = stop >= 0 ? STOPS[stop] : null;

  return (
    <div className="nl-map" data-stop={at?.key} style={{ "--nl-x": at?.x ?? DEPOT } as CSSProperties}>
      <svg viewBox={`0 0 ${W} ${H}`} role="group" aria-label="Your applications as trains on a line. The main line runs from Applied to Offer; the dashed line above holds the ones gone quiet, the grey line below the ones that ended.">
        {/* The stop being looked at. */}
        <rect className="nl-band" x={-34} y={22} width={68} height={ENDED - 22 + 34} rx={34} />

        {unsent > 0 ? <path className="nl-line nl-yard" d={`M ${DEPOT} ${MAIN} V ${MAIN - 34 - Math.min(unsent, YARD_SHOWN) * 18}`} /> : null}
        <path className="nl-line nl-ended nl-draw" pathLength={1} d={`M ${FORK} ${MAIN} L ${FORK + RISE} ${ENDED} H ${STOPS[3].x + 30}`} />
        <path className="nl-line nl-quiet" d={`M ${FORK} ${MAIN} L ${FORK + RISE} ${QUIET} H ${STOPS[1].x}`} />
        {STOPS.map((s, k) => (
          <path key={s.key} className="nl-line nl-main nl-draw" pathLength={1} data-status={s.key} d={`M ${k ? STOPS[k - 1].x : DEPOT} ${MAIN} H ${s.x}`} />
        ))}
        <rect className="nl-end" x={DEPOT - 5} y={MAIN - 15} width={10} height={30} rx={3} />
        <rect className="nl-end nl-end-ended" x={STOPS[3].x + 26} y={ENDED - 13} width={8} height={26} rx={3} />

        <text className="nl-note" x={STOPS[0].x - 58} y={QUIET - 20} textAnchor="end">
          Gone quiet: no news for 14 days
        </text>
        <text className="nl-note" x={FORK + RISE + 10} y={ENDED + 40}>
          Ended: rejected or withdrawn
        </text>
        {model.due.length ? (
          <text className="nl-note" x={STOPS[3].x + 30} y={ENDED + 40} textAnchor="end">
            Ringed in amber: needs you this week
          </text>
        ) : null}
        {unsent > 0 ? (
          <text className="nl-note" x={DEPOT - 30} y={MAIN + 40}>
            <tspan x={DEPOT - 30}>{unsent} not</tspan>
            <tspan x={DEPOT - 30} dy="1.25em">
              sent yet
            </tspan>
            {net.yardMore ? (
              <tspan x={DEPOT - 30} dy="1.25em">
                ({YARD_SHOWN} shown)
              </tspan>
            ) : null}
          </text>
        ) : null}

        {STOPS.map((s, k) => {
          const top = k < 2 ? QUIET : MAIN;
          const [m, q, e] = [net.counts.main[k], net.counts.quiet[k], net.counts.ended[k]];
          const pick = () => choose(stop === k ? -1 : k);
          return (
            <g
              key={s.key}
              className="nl-station"
              data-on={stop === k || undefined}
              role="button"
              tabIndex={0}
              aria-pressed={stop === k}
              aria-label={`${s.label}: ${m} moving, ${k === 3 && net.won ? `${net.won} accepted, ` : ""}${q} gone quiet, ${e} ended here`}
              onClick={pick}
              onKeyDown={(event) => onEnter(event, pick)}
            >
              <rect className="nl-hit" x={s.x - 30} y={top - 56} width={60} height={ENDED - top + 78} />
              <line className="nl-link" x1={s.x} y1={top} x2={s.x} y2={ENDED} />
              <text className="nl-name" x={s.x} y={top - 28} textAnchor={k === 3 ? "end" : "middle"} dx={k === 3 ? 30 : 0}>
                {s.label}
              </text>
              {k < 2 ? <StopMark x={s.x} line="quiet" n={q} /> : null}
              <StopMark x={s.x} line="main" n={k === 3 ? m + net.won : m} />
              <StopMark x={s.x} line="ended" n={e} />
            </g>
          );
        })}

        {net.trains.map((t) => {
          const { row } = t;
          const open = () => model.select(row.id);
          return (
            <g
              key={row.id}
              className="nl-train"
              transform={`translate(${t.x.toFixed(1)} ${t.y})`}
              data-line={t.line}
              data-won={t.won || undefined}
              data-on={(stop >= 0 && t.stop === stop) || undefined}
              data-active={active === t || undefined}
              role="button"
              tabIndex={0}
              aria-label={`${row.company}, ${row.role}, ${row.statusLabel}${row.quiet ? ", gone quiet" : ""}`}
              onClick={open}
              onKeyDown={(event) => onEnter(event, open)}
              onPointerEnter={() => setFocus(row.id)}
              onPointerLeave={() => setFocus((current) => (current === row.id ? null : current))}
              onFocus={() => setFocus(row.id)}
              onBlur={() => setFocus((current) => (current === row.id ? null : current))}
            >
              {/* The page places the train; the arrival animation moves only this inner layer, so the two never fight. */}
              <g className="nl-train-in">
                <rect className="nl-hit" x={-Math.max(t.w, 12) / 2 - 1} y={-17} width={Math.max(t.w, 12) + 2} height={34} />
                {t.due ? <rect className="nl-halo" x={-t.w / 2 - 4} y={-10.5} width={t.w + 8} height={21} rx={10.5} /> : null}
                <rect className="nl-car" x={-t.w / 2} y={-6.5} width={t.w} height={13} rx={Math.min(6.5, t.w / 2)} />
              </g>
            </g>
          );
        })}
      </svg>

      {active ? (
        <div className="nl-card" data-place={active.y < MAIN ? "below" : "above"} data-side={active.x > W * 0.8 ? "end" : active.x < W * 0.2 ? "start" : undefined} style={{ left: pct(active.x, W), top: pct(active.y, H) }}>
          <strong>{active.row.company}</strong>
          <span>{active.row.role}</span>
          <StatusTag row={active.row} />
          <span className="nl-card-data">
            {active.row.appliedOn ? `Sent ${shortDay(active.row.appliedOn, now)}` : isSent(active.row.status) ? "Day sent not noted" : "Not sent yet"}
            {isSent(active.row.status) && active.row.quietDays !== null ? ` · ${active.row.quietDays === 0 ? "news today" : `${active.row.quietDays} d since news`}` : ""}
            {active.due ? " · needs you this week" : ""}
          </span>
        </div>
      ) : null}
    </div>
  );
}

/* ---------------- the board ---------------- */

function Board({ model, net, stop, choose }: { model: TrackerModel; net: Network; stop: number; choose(stop: number): void }) {
  const { now, due } = model;
  const clock = new Date(now);
  const here = stop >= 0 ? net.trains.filter((t) => t.stop === stop) : [];
  const groups: Array<[string, Train[]]> = [
    ["Moving", here.filter((t) => t.line === "main" && !t.won)],
    ["Accepted", here.filter((t) => t.won)],
    ["Gone quiet", here.filter((t) => t.line === "quiet")],
    ["Ended here", here.filter((t) => t.line === "ended")],
  ];

  return (
    <aside className="nl-board" aria-label="Service board">
      <header className="nl-board-head">
        <h2>{stop >= 0 ? STOPS[stop].label : "All stops"}</h2>
        <p className="nl-clock">
          <span>{shortDay(dayOf(now), now)}</span>
          <time>
            {pad(clock.getHours())}:{pad(clock.getMinutes())}
          </time>
        </p>
      </header>

      {stop < 0 ? (
        <div className="nl-board-body">
          <table className="nl-status">
            <thead>
              <tr>
                <th scope="col">Stop</th>
                <th scope="col">Moving</th>
                <th scope="col">Quiet</th>
                <th scope="col">Ended</th>
              </tr>
            </thead>
            <tbody>
              {STOPS.map((s, k) => (
                <tr key={s.key} data-status={s.key}>
                  <th scope="row">
                    <button type="button" onClick={() => choose(k)}>
                      <span className="tk-status-mark" aria-hidden="true" />
                      {s.label}
                    </button>
                  </th>
                  <td>{net.counts.main[k]}</td>
                  <td>{k < 2 ? net.counts.quiet[k] : <span aria-label="does not apply">–</span>}</td>
                  <td>{net.counts.ended[k]}</td>
                </tr>
              ))}
            </tbody>
            <tfoot>
              <tr>
                <th scope="row">Whole line</th>
                <td>{sum(net.counts.main)}</td>
                <td>{sum(net.counts.quiet)}</td>
                <td>{sum(net.counts.ended)}</td>
              </tr>
            </tfoot>
          </table>
          {net.won ? <p className="nl-board-note">{net.won} accepted: the line ends there.</p> : null}

          <h3>Needs you next</h3>
          {due.length ? (
            <ul className="nl-list">
              {due.slice(0, 4).map((item, i) => (
                <li key={`${item.appId}-${item.kind}`} className="nl-row" style={{ "--i": i } as CSSProperties}>
                  <button type="button" className="nl-call" data-late={item.inDays < 0 || undefined} onClick={() => model.select(item.appId)}>
                    <span className="nl-when">{item.kind === "follow-up" ? "Now" : relativeDays(item.inDays)}</span>
                    <span className="nl-what">{item.text}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="nl-board-note">Nothing is due this week.</p>
          )}
          {due.length > 4 ? <p className="nl-board-note">And {due.length - 4} more, listed further down.</p> : null}
        </div>
      ) : (
        <div className="nl-board-body">
          <p className="nl-board-sum">
            {groups[0][1].length} moving{groups[1][1].length ? `, ${groups[1][1].length} accepted` : ""}, {groups[2][1].length} gone quiet, {groups[3][1].length} ended here.
          </p>
          {here.length === 0 ? <p className="nl-board-note">No one is at this stop.</p> : null}
          {groups.map(([title, list]) =>
            list.length ? (
              <section key={title}>
                <h3>
                  {title} <b>{list.length}</b>
                </h3>
                <ul className="nl-list">
                  {list.map((t, i) => (
                    <li key={`${stop}-${t.row.id}`} className="nl-row" style={{ "--i": i } as CSSProperties}>
                      <button type="button" className="nl-call" onClick={() => model.select(t.row.id)}>
                        <span className="nl-when">{t.row.appliedOn ? shortDay(t.row.appliedOn, now) : "–"}</span>
                        <span className="nl-what">
                          <strong>{t.row.company}</strong>
                          <span>{t.row.role}</span>
                        </span>
                        <span className="nl-remark" data-quiet={t.line === "quiet" || undefined}>
                          {remarkOf(t)}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </section>
            ) : null,
          )}
          <button type="button" className="tk-link nl-back" onClick={() => choose(-1)}>
            Back to all stops
          </button>
        </div>
      )}
    </aside>
  );
}

/* ---------------- the look ---------------- */

export function NightLine({ model, onLog }: LookProps) {
  const root = useRef<HTMLDivElement>(null);
  const [stop, setStop] = useState(-1);
  const seekRef = useRef<((stop: number) => void) | null>(null);
  const choose = useCallback((next: number) => {
    if (seekRef.current) seekRef.current(next);
    else setStop(next);
  }, []);
  const s = model.summary;
  const count = model.rows.length;
  const hasTrains = s.sent > 0;

  // Every sent application is counted once: moving, quiet, ended or accepted.
  const headline =
    [`${s.open - s.quiet} still moving`, `${s.quiet} gone quiet`, `${s.closed} ended`, ...(s.byStatus.accepted ? [`${s.byStatus.accepted} accepted`] : [])].join(", ") + ".";

  const net = useMemo(() => buildNetwork(model.rows, new Set(model.due.map((item) => item.appId))), [model.rows, model.due]);

  useMotion(
    root,
    (kit) => {
      const { gsap, reduced, root: el } = kit;
      const stage = el.querySelector<HTMLElement>(".nl-stage");
      const band = el.querySelector<SVGRectElement>(".nl-band");
      const undo: Array<() => void> = [];
      if (stage && !reduced) {
        // Arrival: the lines are drawn from the depot, then the trains run out to their stops.
        gsap.from(".nl-title > span", { y: 36, opacity: 0, duration: 1, ease: "expo.out", stagger: 0.1 });
        gsap.from(".nl-draw", { strokeDashoffset: 1, duration: 1.5, ease: "power2.inOut", stagger: 0.14, delay: 0.15 });
        gsap.from(".nl-quiet, .nl-yard, .nl-end, .nl-note", { opacity: 0, duration: 0.8, ease: "power2.out", delay: 0.9 });
        // These fade in CSS too (a stop dims when another is picked), so both ends are named and the inline value is cleared after.
        gsap.fromTo(".nl-station", { opacity: 0 }, { opacity: 1, duration: 0.7, ease: "power2.out", stagger: 0.16, delay: 0.5, clearProps: "opacity" });
        const trains = gsap.utils.toArray<SVGGElement>(".nl-train-in", el);
        if (trains.length) gsap.from(trains, { x: -150, opacity: 0, duration: 1.2, ease: "power3.out", stagger: 0.03, delay: 0.9 });
        gsap.from(".nl-board", { x: 40, opacity: 0, duration: 1.1, ease: "expo.out", delay: 0.35, clearProps: "transform,opacity" });

        const mm = gsap.matchMedia();
        mm.add("(min-width: 72rem) and (min-height: 42rem)", () => {
          // The scroll moment: the first screen holds while scrolling rides the line, one stop at a time.
          if (!hasTrains) return;
          stage.dataset.ride = "on";
          const xs = [DEPOT, ...STOPS.map((stopAt) => stopAt.x)];
          const ride = { p: 0 };
          const write = () => {
            const i = Math.min(xs.length - 2, Math.floor(ride.p));
            if (band) gsap.set(band, { x: xs[i] + (xs[i + 1] - xs[i]) * (ride.p - i), opacity: Math.min(1, ride.p * 2) });
            setStop(Math.round(ride.p) - 1);
          };
          const tween = gsap.to(ride, { p: STOPS.length, ease: "none", onUpdate: write, scrollTrigger: { trigger: stage, start: "top top", end: "bottom bottom", scrub: 0.6 } });
          seekRef.current = (next) => {
            const st = tween.scrollTrigger;
            if (st) window.scrollTo({ top: st.start + (st.end - st.start) * ((next + 1) / STOPS.length) });
          };
          write();
          return () => {
            delete stage.dataset.ride;
            seekRef.current = null;
            setStop(-1);
          };
        });
        // The page below is one line: it fills as you travel down it. Measured after the ride has set the height of the first screen.
        mm.add("(min-width: 64rem)", () => {
          gsap.fromTo(".nl-rail", { "--nl-p": 0 }, { "--nl-p": 1, ease: "none", scrollTrigger: { trigger: ".nl-below", start: "top 55%", end: "bottom 60%", scrub: 0.5 } });
        });
        undo.push(() => mm.revert());
      }
      sharedReveals(kit);
      return () => undo.forEach((fn) => fn());
    },
    [model.data, count, hasTrains],
  );

  return (
    <div ref={root} className="nl">
      <div className="nl-stage">
        <div className="nl-first">
          <LookNav
            model={model}
            onLog={onLog}
            data={false}
            brand={
              <>
                <span className="nl-bullet" aria-hidden="true">
                  A
                </span>
                Applicable
              </>
            }
          />
          <div className="nl-hero">
            <div className="nl-left">
              {hasTrains ? (
                <h1 className="nl-title">
                  <span>{s.sent} sent.</span>{" "}
                  <span>{headline}</span>
                </h1>
              ) : (
                <div className="nl-empty">
                  <h1 className="nl-title">
                    <span>No trains out yet.</span> <span>Send an application and it joins the line here.</span>
                  </h1>
                  <button type="button" className="tk-button tk-button-primary" onClick={onLog}>
                    Log an application
                  </button>
                </div>
              )}
              <div className="nl-map-wrap">
                <LineMap model={model} net={net} stop={stop} choose={choose} />
              </div>
              <div className="nl-foot">
                <p className="nl-hint">
                  <span className="nl-hint-ride">Scroll to ride the line, stop by stop.</span>
                  <span className="nl-hint-slide">Slide the map sideways to follow the line. </span>
                  <span className="nl-hint-still">Pick a stop to see who is there. Pick a train to open it.</span>
                </p>
                <div className="nl-data">
                  <DataTools model={model} />
                </div>
              </div>
            </div>
            <Board model={model} net={net} stop={stop} choose={choose} />
          </div>
        </div>
      </div>
      <div className="nl-below">
        <span className="nl-rail" aria-hidden="true">
          <span className="nl-rail-run" />
          <span className="nl-rail-head" />
        </span>
        <Sections
          model={model}
          text={{
            funnel: { title: "How far down the line they got", note: "Of everything sent, the share that reached each stop." },
            due: { title: "Needs you this week", note: "Next steps you set, and a follow-up for each one gone quiet." },
          }}
        />
      </div>
    </div>
  );
}
