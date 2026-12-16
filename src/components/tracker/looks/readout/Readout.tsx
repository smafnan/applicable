"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent } from "react";
import { appliedDay, dayOf, dayStart, isSent, QUIET_AFTER_DAYS } from "@/lib/tracker";
import type { Application, ApplicationStatus } from "@/lib/types";
import { sharedReveals, useMotion } from "../../motion";
import { shortDay, type TrackerModel, type TrackerRow } from "../../use-tracker";
import { DataTools, LookNav, Sections, type LookProps } from "../shared";
import "./readout.css";

/*
 * Readout: one ink, one typeface. Every application is a line printed down
 * twelve weeks of paper, from the day it was sent to today. The line is as
 * thick as the stage it had reached, breaks into dashes while there was no
 * news, and stops where the application ended. Scrolling re-sorts the wall.
 */

const DAYS = 84;
const DAY_MS = 86_400_000;
/** The width of a column in its own drawing, and of a line at each stage. */
const COL = 40;
/** The wall is never split into fewer columns than this, so a handful of applications keep the width of a line. */
const MIN_COLS = 12;
const STAGE: Partial<Record<ApplicationStatus, number>> = { applied: 1, screening: 2, interview: 3, offer: 4 };
const WIDTH = [0, 3, 10, 20, 34];
const ENDINGS: readonly ApplicationStatus[] = ["accepted", "rejected", "withdrawn"];

interface Piece {
  y: number;
  h: number;
  w: number;
}
interface Life {
  pieces: Piece[];
  /** Where it ended inside the twelve weeks, and how. */
  end: { y: number; won: boolean } | null;
}

/** The line of one application: a piece for each stretch at a stage, dashed after two weeks without news. */
function lifeOf(app: Application, now: number): Life {
  const applied = dayStart(appliedDay(app));
  if (!isSent(app.status) || applied === null) return { pieces: [], end: null };
  const origin = (dayStart(dayOf(now)) ?? now) - (DAYS - 1) * DAY_MS;
  const toY = (t: number) => (t - origin) / DAY_MS;

  const steps: Array<{ t: number; status: ApplicationStatus }> = [{ t: applied, status: "applied" }];
  for (const change of app.history) {
    const t = Date.parse(change.at);
    const last = steps[steps.length - 1];
    if (!isSent(change.status) || Number.isNaN(t) || change.status === last.status) continue;
    steps.push({ t: Math.max(t, last.t), status: change.status });
  }
  // A status with no dated change behind it: the last edit is the best date there is.
  if (steps[steps.length - 1].status !== app.status) {
    const t = Date.parse(app.updatedAt);
    steps.push({ t: Math.max(Number.isNaN(t) ? now : t, steps[steps.length - 1].t), status: app.status });
  }

  const pieces: Piece[] = [];
  const add = (from: number, to: number, w: number, dashed: boolean) => {
    const a = Math.max(0, from);
    const b = Math.min(DAYS, to);
    if (b <= a) return;
    if (!dashed) pieces.push({ y: a, h: b - a, w });
    else for (let y = a; y < b; y += 2.4) pieces.push({ y, h: Math.min(1, b - y), w });
  };
  for (let i = 0; i < steps.length; i++) {
    const { t, status } = steps[i];
    const from = toY(t);
    if (ENDINGS.includes(status)) {
      return { pieces, end: from >= 0 && from <= DAYS ? { y: Math.min(from, DAYS - 1.2), won: status === "accepted" } : null };
    }
    const to = i + 1 < steps.length ? toY(steps[i + 1].t) : DAYS;
    const w = WIDTH[STAGE[status] ?? 1];
    const quietFrom = status === "applied" || status === "screening" ? Math.min(to, from + QUIET_AFTER_DAYS) : to;
    add(from, quietFrom, w, false);
    add(quietFrom, to, w, true);
  }
  return { pieces, end: null };
}

/* ---------------- the three ways to sort the wall ---------------- */

const ORDERS = [
  { key: "sent", label: "As sent", caption: "In the order you sent them: the oldest on the left." },
  { key: "far", label: "How far", caption: "By how far each one got: the furthest on the left." },
  { key: "quiet", label: "How quiet", caption: "By how long since any news: the longest wait on the left, then the ones that ended." },
] as const;

const bySent = (a: TrackerRow, b: TrackerRow) => (a.appliedOn ?? "9999").localeCompare(b.appliedOn ?? "9999") || a.app.createdAt.localeCompare(b.app.createdAt) || a.id.localeCompare(b.id);
const ended = (row: TrackerRow) => row.status === "rejected" || row.status === "withdrawn";
const waitRank = (row: TrackerRow) => (!isSent(row.status) ? 2 : ended(row) || row.status === "accepted" ? 1 : 0);

/** For each order, the place of every application, left to right. */
function arrange(rows: readonly TrackerRow[]): Array<Map<string, number>> {
  const sent = [...rows].sort(bySent);
  const far = [...rows].sort((a, b) => b.stage - a.stage || Number(ended(a)) - Number(ended(b)) || bySent(a, b));
  const quiet = [...rows].sort((a, b) => waitRank(a) - waitRank(b) || (b.quietDays ?? -1) - (a.quietDays ?? -1) || bySent(a, b));
  return [sent, far, quiet].map((list) => new Map(list.map((row, i) => [row.id, i])));
}

const pad2 = (n: number) => String(n).padStart(2, "0");
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (t: number) => t * t * (3 - 2 * t);

/** 0024: a count on a four-digit readout, the zeros before it left dim. */
function Digits({ n }: { n: number }) {
  const text = String(Math.min(9999, n));
  return (
    <>
      <span aria-hidden="true">
        <span className="ro-zero">{"0".repeat(4 - text.length)}</span>
        {text}
      </span>
      <span className="tk-visually-hidden">{n}</span>
    </>
  );
}

function Wall({ model, slots, order, picked, pick }: { model: TrackerModel; slots: Array<Map<string, number>>; order: number; picked: string | null; pick(id: string): void }) {
  const { rows, now } = model;
  const cross = useRef<HTMLSpanElement>(null);
  const lives = useMemo(() => new Map(rows.map((row) => [row.id, lifeOf(row.app, now)])), [rows, now]);
  const origin = (dayStart(dayOf(now)) ?? now) - (DAYS - 1) * DAY_MS;
  const ticks = [0, 14, 28, 42, 56, 70];

  const onMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const share = clamp01((event.clientY - box.top) / box.height);
    event.currentTarget.style.setProperty("--ro-y", `${(share * 100).toFixed(2)}%`);
    if (cross.current) cross.current.textContent = shortDay(dayOf(origin + Math.min(DAYS - 1, Math.floor(share * DAYS)) * DAY_MS), now);
  };

  return (
    <div className="ro-wall" style={{ "--n": Math.max(MIN_COLS, rows.length) } as CSSProperties}>
      <div className="ro-axis" aria-hidden="true">
        {ticks.map((d) => (
          <span key={d} style={{ top: `${(d / DAYS) * 100}%` }}>
            {shortDay(dayOf(origin + d * DAY_MS), now)}
          </span>
        ))}
        <span className="ro-axis-now" style={{ top: "100%" }}>
          Today
        </span>
      </div>
      <div className="ro-cols" role="group" aria-label="Every application as a line through the last twelve weeks, from the day it was sent down to today. A thicker line is a later stage." onPointerMove={onMove}>
        {rows.map((row) => {
          const life = lives.get(row.id) ?? { pieces: [], end: null };
          const no = (slots[0].get(row.id) ?? 0) + 1;
          return (
            <button
              key={row.id}
              type="button"
              className="ro-col"
              data-id={row.id}
              data-on={picked === row.id || undefined}
              data-kind={!isSent(row.status) ? "unsent" : life.pieces.length === 0 && !life.end ? "off" : undefined}
              style={{ "--slot-s": slots[order].get(row.id) ?? 0 } as CSSProperties}
              aria-label={`${row.company}, ${row.role}, ${row.statusLabel}${row.quiet ? ", gone quiet" : ""}`}
              onClick={() => model.select(row.id)}
              onPointerEnter={() => pick(row.id)}
              onFocus={() => pick(row.id)}
            >
              <svg viewBox={`0 0 ${COL} ${DAYS}`} preserveAspectRatio="none" aria-hidden="true">
                {life.pieces.map((p, k) => (
                  <rect key={k} x={(COL - p.w) / 2} y={p.y} width={p.w} height={p.h} />
                ))}
                {life.end ? life.end.won ? <rect x={3} y={life.end.y - 1.6} width={COL - 6} height={2.8} /> : <rect x={(COL - 22) / 2} y={life.end.y} width={22} height={0.9} /> : null}
              </svg>
              <span className="ro-no" aria-hidden="true">
                {pad2(no)}
              </span>
            </button>
          );
        })}
        <span className="ro-print" aria-hidden="true" />
        <span className="ro-cross" aria-hidden="true">
          <span ref={cross} />
        </span>
      </div>
    </div>
  );
}

export function Readout({ model, onLog }: LookProps) {
  const root = useRef<HTMLDivElement>(null);
  const [order, setOrder] = useState(0);
  const [chosen, setChosen] = useState<string | null>(null);
  const seekRef = useRef<((order: number) => void) | null>(null);
  const s = model.summary;
  const count = model.rows.length;

  const slots = useMemo(() => arrange(model.rows), [model.rows]);
  const slotsRef = useRef(slots);
  useEffect(() => {
    slotsRef.current = slots;
  }, [slots]);

  // Until one is pointed at, the readout shows the application that got furthest.
  const lead = useMemo(() => [...model.rows].sort((a, b) => waitRank(a) - waitRank(b) || b.stage - a.stage || bySent(b, a))[0]?.id ?? null, [model.rows]);
  const picked = model.rows.some((row) => row.id === chosen) ? chosen : lead;
  const hit = model.rows.find((row) => row.id === picked) ?? null;
  const sort = useCallback((next: number) => {
    if (seekRef.current) seekRef.current(next);
    else setOrder(next);
  }, []);

  useMotion(
    root,
    (kit) => {
      const { gsap, reduced, root: el } = kit;
      const stage = el.querySelector<HTMLElement>(".ro-stage");
      const wall = el.querySelector<HTMLElement>(".ro-cols");
      const undo: Array<() => void> = [];
      if (stage && wall && !reduced) {
        // Arrival: the figures set, then the wall prints from twelve weeks ago down to today.
        gsap.from(".ro-figures > div", { y: 44, opacity: 0, duration: 0.9, ease: "expo.out", stagger: 0.07 });
        gsap.fromTo(wall, { clipPath: "inset(0% 0% 100% 0%)" }, { clipPath: "inset(0% 0% 0% 0%)", duration: 1.9, ease: "power1.inOut", delay: 0.35, clearProps: "clipPath" });
        gsap.fromTo(".ro-print", { top: "0%", opacity: 1 }, { top: "100%", duration: 1.9, ease: "power1.inOut", delay: 0.35, onComplete: () => gsap.set(".ro-print", { opacity: 0 }) });
        // The dates also fade in CSS (they step back under the crosshair), so both ends are named and the inline value is cleared after.
        gsap.fromTo(".ro-axis span", { opacity: 0 }, { opacity: 1, duration: 0.5, stagger: 0.22, delay: 0.35, clearProps: "opacity" });
        gsap.from(".ro-tools, .ro-readout, .ro-foot", { opacity: 0, duration: 0.8, ease: "power2.out", delay: 1.3 });

        // The scroll moment: the first screen holds while scrolling re-sorts the wall, each line sliding to its new place.
        const mm = gsap.matchMedia();
        mm.add("(min-width: 64rem) and (min-height: 42rem)", () => {
          const cols = gsap.utils.toArray<HTMLElement>(".ro-col", wall);
          if (cols.length < 4) return;
          stage.dataset.sort = "on";
          const run = { p: 0 };
          const write = () => {
            const all = slotsRef.current;
            const a = Math.min(ORDERS.length - 2, Math.floor(run.p));
            for (const col of cols) {
              const id = col.dataset.id ?? "";
              const from = all[a].get(id) ?? 0;
              const to = all[a + 1].get(id) ?? 0;
              // A wave from the left: each line leaves a little after the one before it.
              const t = smooth(clamp01((run.p - a - 0.16 - (from / cols.length) * 0.2) / 0.48));
              col.style.setProperty("--slot-r", (from + (to - from) * t).toFixed(3));
            }
            setOrder(Math.round(run.p));
          };
          const tween = gsap.to(run, { p: ORDERS.length - 1, ease: "none", onUpdate: write, scrollTrigger: { trigger: stage, start: "top top", end: "bottom bottom", scrub: 0.5 } });
          seekRef.current = (next) => {
            const st = tween.scrollTrigger;
            if (st) window.scrollTo({ top: st.start + (st.end - st.start) * (next / (ORDERS.length - 1)) });
          };
          write();
          return () => {
            delete stage.dataset.sort;
            for (const col of cols) col.style.removeProperty("--slot-r");
            seekRef.current = null;
            setOrder(0);
          };
        });
        undo.push(() => mm.revert());
      }
      sharedReveals(kit);
      return () => undo.forEach((fn) => fn());
    },
    [model.data, count],
  );

  const figures: Array<[number, string]> = [
    [s.sent, "sent"],
    [s.waiting, "waiting to hear"],
    [s.interviews, "interviewing"],
    [s.offers, s.offers === 1 ? "offer" : "offers"],
    [s.closed, "closed"],
  ];

  return (
    <div ref={root} className="ro">
      <div className="ro-stage">
        <div className="ro-first">
          <LookNav model={model} onLog={onLog} data={false} />
          <h1 className="tk-visually-hidden">Application tracker</h1>
          <dl className="ro-figures">
            {figures.map(([n, label]) => (
              <div key={label}>
                <dt>{label}</dt>
                <dd>
                  <Digits n={n} />
                </dd>
              </div>
            ))}
          </dl>

          <div className="ro-tools">
            <div className="ro-sort" role="group" aria-label="Sort the wall">
              {ORDERS.map((option, i) => (
                <button key={option.key} type="button" aria-pressed={order === i} onClick={() => sort(i)}>
                  {option.label}
                </button>
              ))}
            </div>
            <ul className="ro-key" aria-label="How to read a line">
              {[
                ["applied", "Applied"],
                ["screening", "Screening"],
                ["interview", "Interview"],
                ["offer", "Offer"],
                ["quiet", "No news for 14 days"],
                ["ended", "Ended"],
              ].map(([kind, label]) => (
                <li key={kind}>
                  <span className="ro-key-mark" data-kind={kind} aria-hidden="true" />
                  {label}
                </li>
              ))}
            </ul>
          </div>

          {count > 0 ? (
            <Wall model={model} slots={slots} order={order} picked={picked} pick={setChosen} />
          ) : (
            <div className="ro-empty">
              <p>No lines yet. Log an application, or tailor a new one, and it is printed here from the day you send it.</p>
              <button type="button" className="tk-button tk-button-primary" onClick={onLog}>
                Log an application
              </button>
            </div>
          )}

          <div className="ro-readout">
            {hit ? (
              <>
                <span className="ro-readout-no">
                  {pad2((slots[0].get(hit.id) ?? 0) + 1)}
                  <span>/{pad2(count)}</span>
                </span>
                <span className="ro-readout-main">
                  <strong>{hit.company}</strong>
                  <span>
                    {hit.role}
                    {hit.location ? ` · ${hit.location}` : ""}
                  </span>
                </span>
                <dl className="ro-readout-cells">
                  <div>
                    <dt>Status</dt>
                    <dd>{hit.statusLabel}</dd>
                  </div>
                  <div>
                    <dt>Sent</dt>
                    <dd>{hit.appliedOn ? shortDay(hit.appliedOn, model.now) : isSent(hit.status) ? "not noted" : "not yet"}</dd>
                  </div>
                  <div>
                    <dt>Last news</dt>
                    <dd data-quiet={hit.quiet || undefined}>{!isSent(hit.status) || hit.quietDays === null ? "–" : hit.quietDays === 0 ? "today" : `${hit.quietDays} d ago`}</dd>
                  </div>
                </dl>
                <button type="button" className="tk-button tk-button-primary" onClick={() => model.select(hit.id)}>
                  Open
                </button>
              </>
            ) : null}
          </div>

          <div className="ro-foot">
            <p className="ro-caption">
              <span>{ORDERS[order].caption}</span> <span className="ro-hint-sort">Scroll to re-sort the wall.</span>
            </p>
            <div className="ro-data">
              <DataTools model={model} />
            </div>
          </div>
        </div>
      </div>
      <Sections model={model} />
    </div>
  );
}
