"use client";

import Link from "next/link";
import { useId, type ReactNode } from "react";
import { Catalogue, DataSwitch, DueList, FunnelChart, SourceTable, WeeklyChart } from "../parts";
import type { TrackerModel, TrackerRow } from "../use-tracker";

/** What every look is given: the tracker itself, and the way to open the "log an application" form. */
export interface LookProps {
  model: TrackerModel;
  onLog(): void;
}

const LINKS = [
  { href: "/", label: "Applications" },
  { href: "/tracker", label: "Tracker" },
  { href: "/profile", label: "My profile" },
  { href: "/designs", label: "Designs" },
  { href: "/settings", label: "Settings" },
] as const;

/** The tracker's own navigation and tools. Each look places and dresses it through CSS. */
/** Says the figures are made up, and switches to the real ones. Part of the navigation unless a look places it itself. */
export function DataTools({ model }: { model: TrackerModel }) {
  return (
    <>
      {model.data === "sample" ? <span className="tk-sample-flag">Sample data, invented companies</span> : null}
      <DataSwitch model={model} />
    </>
  );
}

export function LookNav({ model, onLog, brand, className = "", data = true }: LookProps & { brand?: ReactNode; className?: string; data?: boolean }) {
  return (
    <header className={`tk-nav ${className}`}>
      <Link href="/" className="tk-brand" aria-label="Applicable, home">
        {brand ?? "Applicable"}
      </Link>
      <nav aria-label="Main" className="tk-nav-links">
        {LINKS.map((link) => (
          <Link key={link.href} href={link.href} aria-current={link.href === "/tracker" ? "page" : undefined}>
            {link.label}
          </Link>
        ))}
      </nav>
      <div className="tk-nav-tools">
        {data ? <DataTools model={model} /> : null}
        <button type="button" className="tk-button" onClick={onLog}>
          Log an application
        </button>
        <Link href="/new" className="tk-button tk-button-primary">
          Tailor a new one
        </Link>
      </div>
    </header>
  );
}

export type SectionKey = "readings" | "activity" | "funnel" | "due" | "sources" | "list";
export interface SectionText {
  title: string;
  note?: string;
}

const TEXT: Record<SectionKey, SectionText> = {
  readings: { title: "What the figures say" },
  activity: { title: "Sent and answered, week by week", note: "The last twelve weeks. An answer counts in the week the first one arrived." },
  funnel: { title: "How far they got", note: "Of everything sent, the share that reached each stage." },
  due: { title: "Needs you this week", note: "Next steps you set, and a follow-up for each one gone quiet." },
  sources: { title: "Where the answers come from", note: "Sent, answered and interviews, by where you found the posting." },
  list: { title: "Every application", note: "Open one to change its status, dates, next step and notes." },
};

function Section({ area, text, children }: { area: SectionKey; text: SectionText; children: ReactNode }) {
  const id = useId();
  return (
    <section className={`tk-section tk-area-${area}`} aria-labelledby={id} data-reveal>
      <header className="tk-section-head">
        <h2 id={id}>{text.title}</h2>
        {text.note ? <p>{text.note}</p> : null}
      </header>
      {children}
    </section>
  );
}

/**
 * Everything below a look's first screen: the analysis in words, the two
 * charts, what is due, the sources and the full list. A look renames the
 * sections with `text` and arranges them through the `tk-area-*` classes.
 */
export function Sections({ model, text = {}, status }: { model: TrackerModel; text?: Partial<Record<SectionKey, SectionText>>; status?: (row: TrackerRow) => ReactNode }) {
  const t = (key: SectionKey) => ({ ...TEXT[key], ...text[key] });
  return (
    <div className="tk-sections">
      <Section area="readings" text={t("readings")}>
        <ol className="tk-readings">
          {model.readings.map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ol>
      </Section>
      <Section area="activity" text={t("activity")}>
        <WeeklyChart model={model} />
      </Section>
      <Section area="funnel" text={t("funnel")}>
        <FunnelChart model={model} />
      </Section>
      <Section area="due" text={t("due")}>
        <DueList model={model} />
      </Section>
      <Section area="sources" text={t("sources")}>
        <SourceTable model={model} />
      </Section>
      <Section area="list" text={t("list")}>
        <Catalogue model={model} status={status} />
      </Section>
    </div>
  );
}
