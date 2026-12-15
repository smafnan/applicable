"use client";

import { useCallback, useMemo, useRef, useState, type CSSProperties } from "react";
import { isSent } from "@/lib/tracker";
import type { ApplicationStatus } from "@/lib/types";
import { sharedReveals, useMotion } from "../../motion";
import { shortDay, type TrackerModel, type TrackerRow } from "../../use-tracker";
import { DataTools, LookNav, Sections, type LookProps } from "../shared";
import "./dispatch.css";

/*
 * Dispatch: every application is a parcel with its own shipping label. The
 * labels ride a belt; scrolling runs the belt under a red scan beam, and the
 * label under the beam is read out below.
 */

/** The parcel's journey, in a courier's words. The plain status is always printed beside it. */
const SHIP_WORD: Record<ApplicationStatus, string> = {
  draft: "Label created",
  ready: "Awaiting pickup",
  applied: "In transit",
  screening: "In customs",
  interview: "Out for delivery",
  offer: "Delivered",
  accepted: "Signed for",
  rejected: "Returned to sender",
  withdrawn: "Recalled by sender",
};

/** The routing code in the box: how far the parcel got. */
const CODE: Record<ApplicationStatus, string> = { draft: "00", ready: "01", applied: "T1", screening: "T2", interview: "T3", offer: "D4", accepted: "D5", rejected: "RTS", withdrawn: "RCL" };

const ORDER: Record<ApplicationStatus, number> = { offer: 0, accepted: 1, interview: 2, screening: 3, applied: 4, ready: 5, draft: 6, rejected: 7, withdrawn: 8 };
const TILTS = [-2.2, 1.4, -0.8, 2, -1.5, 0.9];

/** Bars for a label, the same every time for the same application. */
function bars(seed: string): { marks: Array<[number, number]>; width: number } {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i++) h = Math.imul(h ^ seed.charCodeAt(i), 16777619);
  const marks: Array<[number, number]> = [];
  let x = 0;
  for (let i = 0; i < 46; i++) {
    h = Math.imul(h ^ (h >>> 13), 1274126177) + i;
    const w = 1 + (((h >>> 5) & 7) % 3);
    marks.push([x, w]);
    x += w + 1 + ((h >>> 11) & 1);
  }
  return { marks, width: x };
}

interface Parcel {
  row: TrackerRow;
  /** APL-2026-0007: the year it was written and its number in the order it was made. */
  tracking: string;
}

function parcelsOf(rows: readonly TrackerRow[]): Parcel[] {
  const made = [...rows].sort((a, b) => a.app.createdAt.localeCompare(b.app.createdAt) || a.id.localeCompare(b.id));
  const number = new Map(made.map((row, i) => [row.id, i + 1]));
  return [...rows]
    .sort((a, b) => ORDER[a.status] - ORDER[b.status] || (b.appliedOn ?? "").localeCompare(a.appliedOn ?? "") || a.id.localeCompare(b.id))
    .map((row) => ({ row, tracking: `APL-${(row.appliedOn ?? row.app.createdAt).slice(0, 4)}-${String(number.get(row.id) ?? 0).padStart(4, "0")}` }));
}

function Label({ parcel, index, scanned, now, onOpen, onFocus }: { parcel: Parcel; index: number; scanned: boolean; now: number; onOpen(): void; onFocus(): void }) {
  const { row, tracking } = parcel;
  const code = useMemo(() => bars(row.id), [row.id]);
  return (
    <button
      type="button"
      className="dsp-label"
      data-status={row.status}
      data-scanned={scanned || undefined}
      data-unsent={!isSent(row.status) || undefined}
      style={{ "--tilt": `${TILTS[index % TILTS.length]}deg` } as CSSProperties}
      aria-label={`${row.company}, ${row.role}, ${row.statusLabel}${row.quiet ? ", gone quiet" : ""}`}
      onClick={onOpen}
      onFocus={onFocus}
    >
      <span className="dsp-label-top">
        <span>From: you</span>
        <span>{tracking}</span>
      </span>
      <span className="dsp-label-to">
        <span className="dsp-small">Ship to</span>
        <span className="dsp-company">{row.company}</span>
        <span className="dsp-role">{row.role}</span>
        {row.location ? <span className="dsp-place">{row.location}</span> : null}
      </span>
      <span className="dsp-label-stage">
        <span className="dsp-code">{CODE[row.status]}</span>
        <span className="dsp-stage-words">
          <span className="dsp-stage-name">{SHIP_WORD[row.status]}</span>
          <span className="dsp-stage-plain">
            <span className="tk-status-mark" aria-hidden="true" />
            {row.statusLabel}
          </span>
        </span>
      </span>
      <svg className="dsp-barcode" viewBox={`0 0 ${code.width} 10`} preserveAspectRatio="none" aria-hidden="true">
        {code.marks.map(([x, w]) => (
          <rect key={x} x={x} y={0} width={w} height={10} />
        ))}
      </svg>
      <span className="dsp-label-foot">
        <span>{row.appliedOn ? `Sent ${shortDay(row.appliedOn, now)}` : isSent(row.status) ? "Sent, day not noted" : "Not sent yet"}</span>
        {isSent(row.status) && row.quietDays !== null ? <span data-quiet={row.quiet || undefined}>{row.quietDays === 0 ? "Scanned today" : row.quiet ? `No scan for ${row.quietDays} d` : `Last scan ${row.quietDays} d ago`}</span> : null}
      </span>
    </button>
  );
}

function Belt({ model, scanned, seek }: { model: TrackerModel; scanned: number; seek(index: number): void }) {
  const parcels = useMemo(() => parcelsOf(model.rows), [model.rows]);
  const hit = parcels[scanned] ?? null;
  return (
    <>
      <div className="dsp-window">
        <div className="dsp-belt">
          {parcels.map((parcel, i) => (
            <Label key={parcel.row.id} parcel={parcel} index={i} scanned={i === scanned} now={model.now} onOpen={() => model.select(parcel.row.id)} onFocus={() => seek(i)} />
          ))}
        </div>
        <span className="dsp-beam" aria-hidden="true" />
      </div>
      <div className="dsp-readout">
        <div className="dsp-readout-scan">
        {hit ? (
          <>
            <span className="dsp-readout-count">
              {String(scanned + 1).padStart(2, "0")}/{String(parcels.length).padStart(2, "0")}
            </span>
            <span className="dsp-readout-main">
              <strong>{hit.row.company}</strong>
              <span>
                {SHIP_WORD[hit.row.status]} · {hit.row.statusLabel}
                {hit.row.quiet ? ` · no news for ${hit.row.quietDays} days` : ""}
              </span>
            </span>
            <button type="button" className="tk-button tk-button-primary" onClick={() => model.select(hit.row.id)}>
              Open
            </button>
          </>
        ) : parcels.length === 0 ? (
          <span className="dsp-readout-hint">The belt is empty. Log an application or tailor a new one to put a parcel on it.</span>
        ) : (
          <span className="dsp-readout-hint">
            <span className="dsp-readout-run">Scroll to run the belt. The red beam reads each label as it passes.</span>
            <span className="dsp-readout-still">Slide the belt sideways. Open a label to change it.</span>
          </span>
        )}
        </div>
        <div className="dsp-readout-data">
          <DataTools model={model} />
        </div>
      </div>
    </>
  );
}

export function Dispatch({ model, onLog }: LookProps) {
  const root = useRef<HTMLDivElement>(null);
  const [scanned, setScanned] = useState(-1);
  const seekRef = useRef<((index: number) => void) | null>(null);
  const seek = useCallback((index: number) => seekRef.current?.(index), []);
  const s = model.summary;
  const count = model.rows.length;

  useMotion(
    root,
    (kit) => {
      const { gsap, reduced, root: el } = kit;
      const stage = el.querySelector<HTMLElement>(".dsp-stage");
      const win = el.querySelector<HTMLElement>(".dsp-window");
      const belt = el.querySelector<HTMLElement>(".dsp-belt");
      const undo: Array<() => void> = [];
      if (stage && win && belt && !reduced) {
        // Arrival: the manifest prints, then the first parcels drop onto the belt.
        gsap.from(".dsp-manifest > *", { yPercent: 120, opacity: 0, duration: 0.9, ease: "expo.out", stagger: 0.07 });
        gsap.from(gsap.utils.toArray<HTMLElement>(".dsp-label", belt).slice(0, 7), { y: -140, opacity: 0, duration: 1, ease: "bounce.out", stagger: 0.09, delay: 0.25, clearProps: "transform,opacity" });

        // The scroll moment: the first screen holds while scrolling runs the belt under the beam.
        const mm = gsap.matchMedia();
        mm.add("(min-width: 64rem) and (min-height: 40rem)", () => {
          const travel = () => Math.max(0, belt.scrollWidth - win.clientWidth);
          // The run layout leaves room for the last label to reach the beam, so it is set before measuring.
          stage.dataset.run = "on";
          if (travel() < 200) {
            delete stage.dataset.run;
            return;
          }
          stage.style.setProperty("--dsp-travel", `${Math.round(travel() * 0.55)}px`);
          const labels = gsap.utils.toArray<HTMLElement>(".dsp-label", belt);
          const read = () => {
            const gate = el.querySelector(".dsp-beam")?.getBoundingClientRect();
            const beam = gate ? gate.left + gate.width / 2 : win.getBoundingClientRect().left + win.clientWidth / 2;
            let hit = -1;
            labels.forEach((label, i) => {
              const box = label.getBoundingClientRect();
              if (box.left <= beam && box.right >= beam) hit = i;
            });
            setScanned(hit);
          };
          const tween = gsap.to(belt, { x: () => -travel(), ease: "none", onUpdate: read, scrollTrigger: { trigger: stage, start: "top top", end: "bottom bottom", scrub: 0.6, invalidateOnRefresh: true } });
          seekRef.current = (index) => {
            const st = tween.scrollTrigger;
            if (st && labels.length > 1) window.scrollTo({ top: st.start + (st.end - st.start) * (index / (labels.length - 1)) });
          };
          read();
          return () => {
            delete stage.dataset.run;
            stage.style.removeProperty("--dsp-travel");
            seekRef.current = null;
            setScanned(-1);
          };
        });
        undo.push(() => mm.revert());
      }
      sharedReveals(kit);
      return () => undo.forEach((fn) => fn());
    },
    [model.data, count],
  );

  const manifest: Array<[number, string]> = [
    [s.sent, "sent out"],
    [s.waiting, "in transit"],
    [s.interviews, "out for delivery"],
    [s.offers, "delivered"],
    [s.closed, "returned"],
  ];

  return (
    <div ref={root} className="dsp">
      <div className="dsp-stage">
        <div className="dsp-first">
          <LookNav model={model} onLog={onLog} data={false} />
          <h1 className="tk-visually-hidden">Application tracker</h1>
          <p className="dsp-manifest">
            {manifest.map(([n, words]) => (
              <span key={words}>
                <b>{n}</b> {words}
              </span>
            ))}
          </p>
          <Belt model={model} scanned={scanned} seek={seek} />
        </div>
      </div>
      <Sections
        model={model}
        text={{
          readings: { title: "Delivery report" },
          activity: { title: "Sent out and answered, week by week", note: "The last twelve weeks. An answer counts in the week the first one arrived." },
          funnel: { title: "How far each parcel got", note: "Of everything sent, the share that reached each stage." },
          due: { title: "Waiting on you", note: "Next steps you set, and a follow-up for each one with no news for two weeks." },
          list: { title: "The full manifest", note: "Open one to change its status, dates, next step and notes." },
        }}
      />
    </div>
  );
}
