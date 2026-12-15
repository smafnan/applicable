"use client";

import { useImperativeHandle, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type Ref, type RefObject } from "react";
import { dayOf, dayStart, statusAt, type DueItem, type WeekPoint } from "@/lib/tracker";
import type { ApplicationStatus } from "@/lib/types";
import { sharedReveals, useMotion } from "../../motion";
import { StatusTag } from "../../parts";
import { shortDay, type TrackerModel, type TrackerRow } from "../../use-tracker";
import { DataTools, LookNav, Sections, type LookProps } from "../shared";
import "./orbit.css";

/*
 * Orbit: every sent application is a body circling the offer at the centre.
 * The closer the ring, the further it got. The bezel is a twelve-week clock:
 * scrolling winds its hand back, and the bodies go back to where they were.
 */

type RingKey = "offer" | "interview" | "screening" | "applied" | "closed";

const RINGS: Record<RingKey, { r: number; size: number; label: string; phase: number; spin: number }> = {
  offer: { r: 104, size: 13, label: "Offer", phase: -128, spin: 23 },
  interview: { r: 194, size: 10.5, label: "Interview", phase: 22, spin: 16 },
  screening: { r: 284, size: 8.5, label: "Screening", phase: -52, spin: 11 },
  applied: { r: 374, size: 7, label: "Applied", phase: -75, spin: 7 },
  closed: { r: 440, size: 4.5, label: "Closed", phase: 8, spin: 4 },
};
const RING_ORDER: readonly RingKey[] = ["offer", "interview", "screening", "applied", "closed"];

/** The plate is drawn in a 1000-unit square with a margin for the bezel's flag. */
const CENTRE = 500;
const PAD = 70;
const SIZE = 1000 + PAD * 2;
const BEZEL = 486;
/** The opening left in a ring for its label, in plate units. */
const LABEL_GAP = 176;
/** Where a body waits before it was sent: off the plate. */
const OUT = 640;

const pct = (unit: number) => `${((unit + PAD) / SIZE) * 100}%`;
const rad = (deg: number) => (deg * Math.PI) / 180;
const clamp01 = (n: number) => Math.min(1, Math.max(0, n));
const smooth = (f: number) => f * f * (3 - 2 * f);
const polar = (r: number, deg: number) => ({ x: CENTRE + r * Math.cos(rad(deg)), y: CENTRE + r * Math.sin(rad(deg)) });

function ringOf(status: ApplicationStatus | null): RingKey | null {
  switch (status) {
    case "applied":
    case "screening":
    case "interview":
      return status;
    case "offer":
    case "accepted":
      return "offer";
    case "rejected":
    case "withdrawn":
      return "closed";
    default:
      return null;
  }
}

interface Body {
  row: TrackerRow;
  /** Its place on the ring today, in degrees. */
  base: number;
  /** Degrees it winds back per week. */
  spin: number;
  /** The status and the ring it was on at the end of each week. */
  statuses: Array<ApplicationStatus | null>;
  rings: Array<RingKey | null>;
  due: boolean;
}

/** The last moment of each week; for the current week, now. */
function weekEnds(weeks: readonly WeekPoint[], now: number): number[] {
  return weeks.map((_, i) => (i === weeks.length - 1 ? now : (dayStart(weeks[i + 1].weekStart) ?? now) - 1));
}

function buildSky(rows: readonly TrackerRow[], weeks: readonly WeekPoint[], due: readonly DueItem[], now: number): Body[] {
  const moments = weekEnds(weeks, now);
  const needsYou = new Set(due.map((item) => item.appId));
  const bodies: Body[] = [];
  for (const key of RING_ORDER) {
    const onRing = rows.filter((row) => ringOf(row.status) === key).sort((a, b) => (a.appliedOn ?? "").localeCompare(b.appliedOn ?? "") || a.id.localeCompare(b.id));
    onRing.forEach((row, i) => {
      const statuses = moments.map((moment) => statusAt(row.app, moment, now));
      bodies.push({ row, base: RINGS[key].phase + (360 / onRing.length) * i, spin: RINGS[key].spin, statuses, rings: statuses.map(ringOf), due: needsYou.has(row.id) });
    });
  }
  return bodies;
}

interface Placed {
  body: Body;
  x: number;
  y: number;
  angle: number;
  opacity: number;
  ring: RingKey | null;
  status: ApplicationStatus | null;
}

/** Where a body is at week `time` (fractions glide between weeks), `arrival` of the way through its entrance. */
function place(body: Body, time: number, last: number, arrival: number): Placed {
  const from = Math.min(last, Math.max(0, Math.floor(time)));
  const to = Math.min(last, from + 1);
  const f = smooth(clamp01(time - from));
  const a = body.rings[from];
  const b = body.rings[to];
  const ra = a ? RINGS[a].r : OUT;
  const rb = b ? RINGS[b].r : OUT;
  const e = 1 - (1 - arrival) ** 4;
  const radius = OUT + (ra + (rb - ra) * f - OUT) * e;
  const angle = body.base + (time - last) * body.spin - (1 - e) * 90;
  const shown = (a ? 1 : 0) + ((b ? 1 : 0) - (a ? 1 : 0)) * f;
  const at = f < 0.5 ? from : to;
  // On its way in, a body already wears the colour of the ring it is heading for.
  return { body, ...polar(radius, angle), angle, opacity: shown * e, ring: body.rings[at] ?? body.rings[to], status: body.statuses[at] ?? body.statuses[to] };
}

export interface HeroControl {
  /** Shows the sky as it was at this week (0 is the oldest; fractions glide). */
  setTime(week: number): void;
  /** 0 to 1: how far the bodies are through arriving. */
  setArrival(k: number): void;
}

const numberWord = (n: number, one: string, many: string) => (n === 1 ? one : many);

/** The sky in one sentence. It is rewritten as the clock is wound back. */
function Statement({ counts, when }: { counts: Record<RingKey, number>; when: string | null }) {
  const sent = RING_ORDER.reduce((n, key) => n + counts[key], 0);
  if (sent === 0) return <>{when ? `By ${when}, nothing was sent yet.` : "Nothing sent yet. The sky fills as you apply."}</>;
  const waiting = counts.applied + counts.screening;
  const clauses: Array<[number, string]> = [];
  if (waiting) clauses.push([waiting, "waiting to hear"]);
  if (counts.interview) clauses.push([counts.interview, "interviewing"]);
  if (counts.offer) clauses.push([counts.offer, `${numberWord(counts.offer, "offer", "offers")} in hand`]);
  if (counts.closed) clauses.push([counts.closed, "closed"]);
  // One clause to a line: the sentence reads down the slab like a list.
  return (
    <>
      <span>
        <b>{sent}</b> sent{when ? ` by ${when}` : ""}.{" "}
      </span>
      {clauses.map(([n, words], i) => (
        <span key={words}>
          {i > 0 && i === clauses.length - 1 ? "and " : ""}
          <b>{n}</b> {words}
          {i === clauses.length - 1 ? "." : clauses.length > 2 ? ", " : " "}
        </span>
      ))}
    </>
  );
}

function Hero({ model, control, seek, onLog }: { model: TrackerModel; control: Ref<HeroControl>; seek: RefObject<((week: number) => void) | null>; onLog(): void }) {
  const { rows, weeks, due, now } = model;
  const last = weeks.length - 1;
  const [time, setTime] = useState(last);
  const [arrival, setArrival] = useState(1);
  const [focus, setFocus] = useState<string | null>(null);
  useImperativeHandle(control, () => ({ setTime, setArrival }), []);

  const bodies = useMemo(() => buildSky(rows, weeks, due, now), [rows, weeks, due, now]);
  const week = Math.min(last, Math.max(0, Math.round(time)));
  const today = week === last;
  const when = today ? null : shortDay(weeks[week].weekStart, now);
  const by = today ? null : shortDay(dayOf(weekEnds(weeks, now)[week]), now);

  const placed = bodies.map((body, i) => place(body, time, last, clamp01(arrival * 1.6 - (i / Math.max(1, bodies.length)) * 0.6)));
  const counts: Record<RingKey, number> = { offer: 0, interview: 0, screening: 0, applied: 0, closed: 0 };
  for (const body of bodies) {
    const ring = body.rings[week];
    if (ring) counts[ring] += 1;
  }
  const active = placed.find((p) => p.body.row.id === focus && p.opacity > 0.5) ?? null;
  const hand = -90 + (time - last) * 30;
  const flag = polar(BEZEL + 44, hand);

  const open = (id: string) => model.select(id);
  const onKey = (event: KeyboardEvent, id: string) => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      open(id);
    }
  };

  return (
    <div className="orbit-hero">
      <div className="orbit-panel">
        <h1 className="tk-visually-hidden">Application tracker</h1>
        <p className="orbit-log">
          <Statement counts={counts} when={by} />
        </p>
        <div className="orbit-panel-foot">
          {bodies.length === 0 ? (
            <button type="button" className="tk-button tk-button-primary" onClick={onLog}>
              Log an application
            </button>
          ) : (
            <ul className="orbit-key" data-past={!today || undefined}>
              <li>
                <span className="orbit-key-mark" data-kind="quiet" aria-hidden="true" />
                <span>
                  <b>{model.summary.quiet}</b> drawn hollow: no news for 14 days or more
                </span>
              </li>
              <li>
                <span className="orbit-key-mark" data-kind="due" aria-hidden="true" />
                <span>
                  <b>{due.length}</b> ringed: {numberWord(due.length, "needs", "need")} you this week
                </span>
              </li>
              {model.summary.unsent > 0 ? (
                <li>
                  <span className="orbit-key-mark" data-kind="pad" aria-hidden="true" />
                  <span>
                    <b>{model.summary.unsent}</b> written, not sent yet
                  </span>
                </li>
              ) : null}
            </ul>
          )}
          <p className="orbit-hint">
            <span aria-hidden="true" className="orbit-hint-arrow" />
            Scroll to wind the sky back twelve weeks
          </p>
        </div>
      </div>

      <div className="orbit-field">
        <div className="orbit-sky-wrap">
          <div className="orbit-sky" data-focus={active ? "" : undefined} data-ring={active?.ring ?? undefined}>
            <svg viewBox={`${-PAD} ${-PAD} ${SIZE} ${SIZE}`} role="group" aria-label={`Applications by stage${when ? `, as of the week of ${when}` : ", today"}. Closer to the centre is closer to an offer.`}>
              <defs>
                <radialGradient id="orbit-glow">
                  <stop offset="0" stopColor="#ffc531" stopOpacity="0.38" />
                  <stop offset="0.35" stopColor="#ffc531" stopOpacity="0.1" />
                  <stop offset="1" stopColor="#ffc531" stopOpacity="0" />
                </radialGradient>
              </defs>
              <circle cx={CENTRE} cy={CENTRE} r={300} fill="url(#orbit-glow)" />
              <circle className="orbit-bezel" cx={CENTRE} cy={CENTRE} r={BEZEL} />
              {weeks.map((point, i) => {
                const a = polar(BEZEL - 9, -90 + (i - last) * 30);
                const b = polar(BEZEL + 9, -90 + (i - last) * 30);
                return <line key={point.weekStart} className="orbit-tick" data-on={i === week || undefined} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
              })}
              <g className="orbit-hand" transform={`rotate(${hand + 90} ${CENTRE} ${CENTRE})`}>
                <line x1={CENTRE} y1={CENTRE - BEZEL + 26} x2={CENTRE} y2={CENTRE - BEZEL - 20} />
                <path d={`M ${CENTRE - 9} ${CENTRE - BEZEL - 20} L ${CENTRE + 9} ${CENTRE - BEZEL - 20} L ${CENTRE} ${CENTRE - BEZEL - 4} Z`} />
              </g>
              {RING_ORDER.map((key) => {
                // Each ring is left open at the foot, where its name and count are written.
                const round = 2 * Math.PI * RINGS[key].r;
                const gap = key === "closed" ? 0 : LABEL_GAP;
                return (
                  <circle
                    key={key}
                    className={`orbit-ring orbit-ring-${key}`}
                    cx={CENTRE}
                    cy={CENTRE}
                    r={RINGS[key].r}
                    strokeDasharray={gap ? `${round - gap} ${gap}` : undefined}
                    strokeDashoffset={gap ? (round * 3) / 4 - gap / 2 : undefined}
                  />
                );
              })}
              <circle className="orbit-core" cx={CENTRE} cy={CENTRE} r={30} />
              {active ? <line className="orbit-leader" x1={CENTRE} y1={CENTRE} x2={active.x} y2={active.y} /> : null}
              {placed.map((p) => {
                const { row } = p.body;
                const ring = p.ring ?? "applied";
                const hidden = p.opacity < 0.5;
                return (
                  <g
                    key={row.id}
                    className="orbit-body"
                    transform={`translate(${p.x.toFixed(2)} ${p.y.toFixed(2)})`}
                    style={{ "--o": p.opacity.toFixed(3) } as CSSProperties}
                    data-status={p.status ?? undefined}
                    data-quiet={(today && row.quiet) || undefined}
                    data-active={active?.body === p.body || undefined}
                    role="button"
                    tabIndex={hidden ? -1 : 0}
                    aria-hidden={hidden || undefined}
                    aria-label={`${row.company}, ${row.role}, ${row.statusLabel}${row.quiet ? ", gone quiet" : ""}`}
                    onClick={() => open(row.id)}
                    onKeyDown={(event) => onKey(event, row.id)}
                    onPointerEnter={() => setFocus(row.id)}
                    onPointerLeave={() => setFocus((current) => (current === row.id ? null : current))}
                    onFocus={() => setFocus(row.id)}
                    onBlur={() => setFocus((current) => (current === row.id ? null : current))}
                  >
                    <circle className="orbit-hit" r={22} />
                    {today && p.body.due ? <circle className="orbit-halo" r={RINGS[ring].size + 8} /> : null}
                    <circle className="orbit-dot" r={RINGS[ring].size} />
                  </g>
                );
              })}
            </svg>

            <div className="orbit-labels" aria-hidden="true">
              {RING_ORDER.map((key) => (
                <span key={key} className="orbit-ring-label" data-ring={key} style={{ left: pct(CENTRE), top: pct(CENTRE + RINGS[key].r) }}>
                  {RINGS[key].label} <b>{counts[key]}</b>
                </span>
              ))}
              {placed
                .filter((p) => p.opacity > 0.6 && (p.ring === "offer" || p.ring === "interview"))
                .map((p) => (
                  <span key={p.body.row.id} className="orbit-name" data-side={Math.cos(rad(p.angle)) >= 0 ? "right" : "left"} style={{ left: pct(p.x), top: pct(p.y), opacity: p.opacity }}>
                    {p.body.row.company}
                  </span>
                ))}
              <span className="orbit-flag" style={{ left: pct(flag.x), top: pct(flag.y) }}>
                {today ? "Today" : when}
              </span>
            </div>

            {active ? (
              <div className="orbit-card" data-side={active.x >= CENTRE ? "left" : "right"} style={{ left: pct(active.x), top: pct(active.y) }}>
                <strong>{active.body.row.company}</strong>
                <span>{active.body.row.role}</span>
                <StatusTag row={active.body.row} />
                <span className="orbit-card-data">
                  {active.body.row.appliedOn ? `Applied ${shortDay(active.body.row.appliedOn, now)}` : "Day applied not noted"}
                  {active.body.row.quietDays !== null ? ` · ${active.body.row.quietDays === 0 ? "news today" : `${active.body.row.quietDays} d since news`}` : ""}
                </span>
              </div>
            ) : null}
          </div>
        </div>

        <div className="orbit-foot">
        {bodies.length > 0 ? (
          <label className="orbit-dial">
            <span>Look back</span>
            <input
              type="range"
              min={0}
              max={last}
              step={1}
              value={week}
              aria-valuetext={today ? "Today" : `Week of ${when}`}
              onChange={(event) => {
                const next = Number(event.target.value);
                if (seek.current) seek.current(next);
                else setTime(next);
              }}
            />
            <output>{today ? "Today" : `Week of ${when}`}</output>
          </label>
        ) : null}
          <div className="orbit-data">
            <DataTools model={model} />
          </div>
        </div>
      </div>
    </div>
  );
}

export function Orbit({ model, onLog }: LookProps) {
  const root = useRef<HTMLDivElement>(null);
  const control = useRef<HeroControl>(null);
  const seek = useRef<((week: number) => void) | null>(null);
  const last = model.weeks.length - 1;
  const hasSky = model.summary.sent > 0;

  useMotion(
    root,
    (kit) => {
      const { gsap, reduced, root: el } = kit;
      const stage = el.querySelector<HTMLElement>(".orbit-stage");
      const hero = control.current;
      const undo: Array<() => void> = [];
      if (stage && hero && !reduced) {
        // Arrival: the panel slides in, the rings open, and the bodies fall into orbit one after another.
        const arrival = { k: 0 };
        hero.setArrival(0);
        gsap.to(arrival, { k: 1, duration: 2.4, ease: "none", delay: 0.2, onUpdate: () => hero.setArrival(arrival.k) });
        undo.push(() => control.current?.setArrival(1));
        gsap.from(".orbit-panel", { xPercent: -100, duration: 1.3, ease: "expo.out" });
        gsap.from(".orbit-log, .orbit-key li, .orbit-hint", { y: 28, opacity: 0, duration: 1.1, ease: "expo.out", stagger: 0.09, delay: 0.45 });
        gsap.from(".orbit-ring, .orbit-bezel", { scale: 0.55, opacity: 0, svgOrigin: `${CENTRE} ${CENTRE}`, duration: 1.8, ease: "expo.out", stagger: 0.07 });
        gsap.from(".orbit-hand, .orbit-tick, .orbit-labels, .orbit-dial", { opacity: 0, duration: 0.9, ease: "power2.out", delay: 1.1 });

        // The scroll moment: on a screen with room for it, the first screen stays put while scrolling winds the clock back.
        const mm = gsap.matchMedia();
        mm.add("(min-width: 64rem) and (min-height: 40rem)", () => {
          if (!hasSky) return;
          stage.dataset.wind = "on";
          const clock = { week: last };
          const tween = gsap.to(clock, {
            week: 0,
            ease: "none",
            onUpdate: () => hero.setTime(clock.week),
            scrollTrigger: { trigger: stage, start: "top top", end: "bottom bottom", scrub: 0.7 },
          });
          seek.current = (week) => {
            const st = tween.scrollTrigger;
            if (st) window.scrollTo({ top: st.start + (st.end - st.start) * (1 - week / last) });
          };
          return () => {
            delete stage.dataset.wind;
            seek.current = null;
            control.current?.setTime(last);
          };
        });
        undo.push(() => mm.revert());

        // The plate leans a little towards the pointer.
        const sky = el.querySelector<HTMLElement>(".orbit-sky");
        if (sky && window.matchMedia("(hover: hover) and (pointer: fine)").matches) {
          const tiltX = gsap.quickTo(sky, "rotationX", { duration: 0.9, ease: "power3.out" });
          const tiltY = gsap.quickTo(sky, "rotationY", { duration: 0.9, ease: "power3.out" });
          const move = (event: PointerEvent) => {
            const box = stage.getBoundingClientRect();
            tiltY(((event.clientX - box.left) / box.width - 0.5) * 7);
            tiltX(-((event.clientY - box.top) / Math.max(1, window.innerHeight) - 0.5) * 7);
          };
          const rest = () => {
            tiltX(0);
            tiltY(0);
          };
          stage.addEventListener("pointermove", move);
          stage.addEventListener("pointerleave", rest);
          undo.push(() => {
            stage.removeEventListener("pointermove", move);
            stage.removeEventListener("pointerleave", rest);
          });
        }
      }
      sharedReveals(kit);
      return () => undo.forEach((fn) => fn());
    },
    [model.data, hasSky, last],
  );

  return (
    <div ref={root} className="orbit">
      <div className="orbit-stage">
        <div className="orbit-first">
          <LookNav model={model} onLog={onLog} data={false} />
          <Hero model={model} control={control} seek={seek} onLog={onLog} />
        </div>
      </div>
      <Sections
        model={model}
        text={{
          readings: { title: "What the sky says" },
          activity: { title: "The same twelve weeks, laid flat", note: "Sent, and first answers, week by week. An answer counts in the week it arrived." },
          funnel: { title: "How close they came", note: "Of everything sent, the share that reached each ring." },
        }}
      />
    </div>
  );
}
