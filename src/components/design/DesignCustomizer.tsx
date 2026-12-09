"use client";

import type { ReactNode } from "react";
import { Field, Input, SegmentedControl, Select } from "@/components/ui";
import { FONT_LIST } from "@/lib/design/fonts";
import { BULLET_STYLES, DATE_POSITIONS, DEFAULT_SIDEBAR_BLOCKS, HEADER_STYLES, HEADING_DECORATIONS, SKILL_STYLES, type DesignSpec } from "@/lib/design/spec";
import { cn } from "@/lib/utils";

const ACCENTS = ["#2c47d6", "#0f766e", "#0e7490", "#7c3aed", "#be123c", "#b45309", "#15803d", "#334155", "#111827"];

const label = (v: string) => v.replace(/-/g, " ").replace(/^\w/, (c) => c.toUpperCase());
const options = <T extends string>(values: readonly T[]) => values.map((v) => ({ value: v, label: label(v) }));

const FONT_OPTIONS = FONT_LIST.map((f) => ({ value: f.id as string, label: f.label, description: f.category === "serif" ? "Serif" : f.category === "mono" ? "Monospace" : "Sans-serif" }));

function Group({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-eyebrow mb-2 text-ink-faint">{title}</legend>
      {children}
    </fieldset>
  );
}

function Range({ label: text, value, min, max, step, unit = "", onChange }: { label: string; value: number; min: number; max: number; step: number; unit?: string; onChange: (v: number) => void }) {
  return (
    <Field label={text} labelAction={<span className="text-xs font-semibold tabular-nums text-ink-muted">{value}{unit}</span>}>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} className="h-8 w-full accent-[var(--color-accent)]" />
    </Field>
  );
}

function Color({ label: text, value, onChange, swatches }: { label: string; value: string; onChange: (v: string) => void; swatches?: string[] }) {
  return (
    <Field label={text} labelFor="group">
      <div className="flex flex-wrap items-center gap-1.5">
        {swatches?.map((c) => (
          <button
            key={c}
            type="button"
            onClick={() => onChange(c)}
            aria-label={`Use colour ${c}`}
            aria-pressed={value.toLowerCase() === c}
            className={cn("size-7 rounded-full border border-black/10 transition-transform hover:scale-110", value.toLowerCase() === c && "ring-2 ring-ink ring-offset-2")}
            style={{ backgroundColor: c }}
          />
        ))}
        <label className="relative grid size-7 cursor-pointer place-items-center overflow-hidden rounded-full border border-line-strong" style={{ backgroundColor: value }} title="Pick any colour">
          <input type="color" value={value} onChange={(e) => onChange(e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" aria-label={`${text}: custom colour`} />
        </label>
        <span className="ml-1 font-mono text-xs text-ink-muted uppercase">{value}</span>
      </div>
    </Field>
  );
}

/** Controls for the parts of a design people actually change. */
export function DesignCustomizer({ design, onChange, showName = false }: { design: DesignSpec; onChange: (next: DesignSpec) => void; showName?: boolean }) {
  const set = <K extends keyof DesignSpec>(key: K, patch: Partial<DesignSpec[K]>) =>
    onChange({ ...design, [key]: { ...(design[key] as object), ...(patch as object) } } as DesignSpec);
  const sidebar = design.layout.type !== "single";

  return (
    <div className="space-y-7">
      {showName ? (
        <Field label="Design name">
          <Input value={design.name} onChange={(e) => onChange({ ...design, name: e.target.value })} />
        </Field>
      ) : null}

      <Group title="Colour">
        <Color label="Accent" value={design.colors.accent} onChange={(v) => set("colors", { accent: v })} swatches={ACCENTS} />
        <div className="grid grid-cols-2 gap-3">
          <Color label="Headings" value={design.colors.heading} onChange={(v) => set("colors", { heading: v })} />
          <Color label="Body text" value={design.colors.text} onChange={(v) => set("colors", { text: v })} />
          {sidebar ? <Color label="Sidebar" value={design.colors.sidebarBg} onChange={(v) => set("colors", { sidebarBg: v })} /> : null}
          {sidebar ? <Color label="Sidebar text" value={design.colors.sidebarText} onChange={(v) => set("colors", { sidebarText: v })} /> : null}
          {design.header.style === "band" ? <Color label="Header band" value={design.colors.headerBg} onChange={(v) => set("colors", { headerBg: v })} /> : null}
          {design.header.style === "band" ? <Color label="Header text" value={design.colors.headerText} onChange={(v) => set("colors", { headerText: v })} /> : null}
        </div>
      </Group>

      <Group title="Type">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Heading font">
            <Select value={design.fonts.heading as string} onValueChange={(v) => set("fonts", { heading: v as DesignSpec["fonts"]["heading"] })} options={FONT_OPTIONS} size="sm" />
          </Field>
          <Field label="Body font">
            <Select value={design.fonts.body as string} onValueChange={(v) => set("fonts", { body: v as DesignSpec["fonts"]["body"] })} options={FONT_OPTIONS} size="sm" />
          </Field>
        </div>
        <Range label="Text size" value={design.fonts.baseSize} min={8.5} max={12} step={0.25} unit=" pt" onChange={(v) => set("fonts", { baseSize: v })} />
        <Range label="Line spacing" value={design.fonts.lineHeight} min={1.15} max={1.6} step={0.05} onChange={(v) => set("fonts", { lineHeight: Number(v.toFixed(2)) })} />
        <Range label="Name size" value={design.header.nameSize} min={18} max={40} step={1} unit=" pt" onChange={(v) => set("header", { nameSize: v })} />
      </Group>

      <Group title="Page">
        <Field label="Layout" labelFor="group">
          <SegmentedControl
            aria-label="Layout"
            layout="fill"
            size="sm"
            value={design.layout.type}
            onValueChange={(v) =>
              // A design learned from a one-column sample has no sidebar blocks: give it the usual ones.
              set("layout", v !== "single" && design.layout.sidebarBlocks.length === 0 ? { type: v, sidebarBlocks: [...DEFAULT_SIDEBAR_BLOCKS] } : { type: v })
            }
            options={[
              { value: "single", label: "One column" },
              { value: "sidebar-left", label: "Sidebar left" },
              { value: "sidebar-right", label: "Sidebar right" },
            ]}
          />
        </Field>
        {sidebar ? <p className="text-xs leading-relaxed text-attention-ink">Two-column layouts look great but some applicant tracking systems read them out of order. The Word export is always single-column.</p> : null}
        <Range label="Margins" value={design.page.margin} min={9} max={24} step={1} unit=" mm" onChange={(v) => set("page", { margin: v })} />
        <Range label="Space between sections" value={design.spacing.section} min={8} max={24} step={1} unit=" pt" onChange={(v) => set("spacing", { section: v })} />
        <Range label="Space between entries" value={design.spacing.item} min={3} max={14} step={1} unit=" pt" onChange={(v) => set("spacing", { item: v })} />
      </Group>

      <Group title="Details">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Header">
            <Select value={design.header.style} onValueChange={(v) => set("header", { style: v })} options={options(HEADER_STYLES)} size="sm" />
          </Field>
          <Field label="Header alignment">
            <Select value={design.header.align} onValueChange={(v) => set("header", { align: v })} options={options(["left", "center", "right"] as const)} size="sm" />
          </Field>
          <Field label="Section headings">
            <Select value={design.sectionHeading.decoration} onValueChange={(v) => set("sectionHeading", { decoration: v })} options={options(HEADING_DECORATIONS)} size="sm" />
          </Field>
          <Field label="Heading case">
            <Select value={design.sectionHeading.case} onValueChange={(v) => set("sectionHeading", { case: v })} options={[{ value: "upper", label: "UPPERCASE" }, { value: "title", label: "Title Case" }]} size="sm" />
          </Field>
          <Field label="Dates">
            <Select value={design.entry.datePosition} onValueChange={(v) => set("entry", { datePosition: v })} options={options(DATE_POSITIONS)} size="sm" />
          </Field>
          <Field label="Bullets">
            <Select value={design.entry.bullet} onValueChange={(v) => set("entry", { bullet: v })} options={options(BULLET_STYLES)} size="sm" />
          </Field>
          <Field label="Skills">
            <Select value={design.skills.style} onValueChange={(v) => set("skills", { style: v })} options={options(SKILL_STYLES)} size="sm" />
          </Field>
          <Field label="Photo">
            <Select value={design.header.photo} onValueChange={(v) => set("header", { photo: v })} options={options(["none", "circle", "rounded", "square"] as const)} size="sm" />
          </Field>
        </div>
      </Group>
    </div>
  );
}
