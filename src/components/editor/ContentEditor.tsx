"use client";

import { useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { ArrowDown, ArrowUp, ChevronDown, Eye, EyeOff, ImagePlus, Plus, Trash2 } from "lucide-react";
import { Button, Chip, Field, IconButton, Input, Textarea, Tooltip, toast } from "@/components/ui";
import { newId } from "@/lib/resume";
import { STANDARD_SECTION_TITLES, type ResumeDoc, type SectionKey, type SectionKind } from "@/lib/types";
import { cn } from "@/lib/utils";
import { RewriteButton } from "./rewrite";

/** The content shared by the master profile and a tailored CV. */
export type ResumeContent = Pick<
  ResumeDoc,
  "contact" | "summary" | "experience" | "education" | "skills" | "projects" | "certifications" | "languages" | "custom"
>;

export interface SectionLayout {
  order: SectionKey[];
  hidden: SectionKey[];
  titles: Record<string, string>;
  onMove: (key: SectionKey, dir: -1 | 1) => void;
  onToggle: (key: SectionKey) => void;
  onTitle: (key: SectionKey, title: string) => void;
}

export interface ContentEditorProps<T extends ResumeContent> {
  value: T;
  onChange: (fn: (prev: T) => T) => void;
  /** Section order / visibility / heading controls (tailored CVs only). */
  layout?: SectionLayout;
  /** Section opened initially. */
  initialOpen?: string;
}

/* ------------------------------------------------------------------ */
/* small array helpers                                                 */
/* ------------------------------------------------------------------ */

const patchAt = <T,>(arr: T[], i: number, patch: Partial<T>): T[] => arr.map((x, j) => (j === i ? { ...x, ...patch } : x));
const removeAt = <T,>(arr: T[], i: number): T[] => arr.filter((_, j) => j !== i);
function moveAt<T>(arr: T[], i: number, dir: -1 | 1): T[] {
  const j = i + dir;
  if (j < 0 || j >= arr.length) return arr;
  const next = arr.slice();
  [next[i], next[j]] = [next[j], next[i]];
  return next;
}

/* ------------------------------------------------------------------ */
/* building blocks                                                     */
/* ------------------------------------------------------------------ */

function Text({ label, value, onChange, placeholder, className }: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; className?: string }) {
  return (
    <Field label={label} className={className}>
      <Input size="sm" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} />
    </Field>
  );
}

function RowActions({ index, count, onMove, onRemove, label }: { index: number; count: number; onMove: (dir: -1 | 1) => void; onRemove: () => void; label: string }) {
  return (
    <div className="flex shrink-0 items-center">
      <IconButton aria-label={`Move ${label} up`} variant="ghost" size="sm" disabled={index === 0} onClick={() => onMove(-1)}>
        <ArrowUp aria-hidden="true" />
      </IconButton>
      <IconButton aria-label={`Move ${label} down`} variant="ghost" size="sm" disabled={index === count - 1} onClick={() => onMove(1)}>
        <ArrowDown aria-hidden="true" />
      </IconButton>
      <IconButton aria-label={`Remove ${label}`} variant="ghost" size="sm" onClick={onRemove} className="hover:bg-gap-soft hover:text-gap-ink">
        <Trash2 aria-hidden="true" />
      </IconButton>
    </div>
  );
}

function AddButton({ children, onClick }: { children: ReactNode; onClick: () => void }) {
  return (
    <Button variant="secondary" size="sm" leadingIcon={<Plus aria-hidden="true" />} onClick={onClick}>
      {children}
    </Button>
  );
}

/** One line per bullet, with reorder / remove and an AI rewrite. */
export function BulletsEditor({ label = "Bullet points", bullets, onChange, kind = "bullet", addLabel = "Add bullet", placeholder }: {
  label?: string;
  bullets: string[];
  onChange: (next: string[]) => void;
  kind?: "bullet" | "paragraph";
  addLabel?: string;
  placeholder?: string;
}) {
  return (
    <div className="space-y-2">
      <p className="text-[0.8125rem] font-semibold text-ink-soft">{label}</p>
      {bullets.map((bullet, i) => (
        <div key={i} className="flex items-start gap-1">
          <Textarea
            autoGrow
            minRows={kind === "paragraph" ? 3 : 1}
            value={bullet}
            onChange={(e) => onChange(bullets.map((b, j) => (j === i ? e.target.value : b)))}
            aria-label={`${label} ${i + 1}`}
            placeholder={placeholder}
            wrapperClassName="min-w-0 flex-1"
            className="text-[0.8125rem] leading-relaxed"
          />
          <div className="flex shrink-0 flex-col sm:flex-row">
            <RewriteButton text={bullet} kind={kind} onApply={(t) => onChange(bullets.map((b, j) => (j === i ? t : b)))} />
            <RowActions index={i} count={bullets.length} label={`${kind} ${i + 1}`} onMove={(dir) => onChange(moveAt(bullets, i, dir))} onRemove={() => onChange(removeAt(bullets, i))} />
          </div>
        </div>
      ))}
      <AddButton onClick={() => onChange([...bullets, ""])}>{addLabel}</AddButton>
    </div>
  );
}

/** Chips with an input: Enter or comma adds, Backspace on empty removes the last. */
export function TagInput({ label, values, onChange, placeholder = "Type and press Enter" }: { label: string; values: string[]; onChange: (next: string[]) => void; placeholder?: string }) {
  const [draft, setDraft] = useState("");
  const commit = (raw: string) => {
    const parts = raw.split(/[,;\n]/).map((p) => p.trim()).filter(Boolean);
    if (!parts.length) return;
    const seen = new Set(values.map((v) => v.toLowerCase()));
    const fresh = parts.filter((p) => !seen.has(p.toLowerCase()) && seen.add(p.toLowerCase()));
    if (fresh.length) onChange([...values, ...fresh]);
    setDraft("");
  };
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commit(draft);
    } else if (e.key === "Backspace" && !draft && values.length) {
      onChange(values.slice(0, -1));
    }
  };
  return (
    <Field label={label}>
      <div className="flex flex-wrap items-center gap-1.5 rounded-control border border-line-strong bg-surface p-2 focus-within:border-accent focus-within:ring-2 focus-within:ring-accent/20">
        {values.map((v, i) => (
          <Chip key={`${v}-${i}`} size="sm" onRemove={() => onChange(removeAt(values, i))} removeLabel={`Remove ${v}`}>
            {v}
          </Chip>
        ))}
        <input
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          onBlur={() => commit(draft)}
          onPaste={(e) => {
            const text = e.clipboardData.getData("text");
            if (/[,;\n]/.test(text)) {
              e.preventDefault();
              commit(text);
            }
          }}
          placeholder={values.length ? "" : placeholder}
          aria-label={`Add to ${label}`}
          className="h-7 min-w-28 flex-1 bg-transparent px-1 text-[0.8125rem] text-ink outline-none placeholder:text-ink-ghost"
        />
      </div>
    </Field>
  );
}

function ItemCard({ title, subtitle, actions, children }: { title: string; subtitle?: string; actions: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="rounded-card border border-line bg-surface-soft">
      <div className="flex items-center gap-1 py-1.5 pr-1.5 pl-3">
        <button type="button" onClick={() => setOpen((o) => !o)} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 rounded-md py-1 text-left">
          <ChevronDown aria-hidden="true" className={cn("size-4 shrink-0 text-ink-faint transition-transform", !open && "-rotate-90")} />
          <span className="min-w-0 truncate text-[0.8125rem] font-bold text-ink">
            {title || "Untitled"}
            {subtitle ? <span className="font-medium text-ink-muted"> · {subtitle}</span> : null}
          </span>
        </button>
        {actions}
      </div>
      {open ? <div className="space-y-3 border-t border-line p-3">{children}</div> : null}
    </div>
  );
}

function SectionCard({ id, title, count, open, onOpen, layout, sectionKey, children }: {
  id: string;
  title: string;
  count?: number;
  open: boolean;
  onOpen: (id: string | null) => void;
  layout?: SectionLayout;
  sectionKey?: SectionKey;
  children: ReactNode;
}) {
  const hidden = !!(layout && sectionKey && layout.hidden.includes(sectionKey));
  const index = layout && sectionKey ? layout.order.indexOf(sectionKey) : -1;
  return (
    <section className={cn("rounded-card border bg-surface shadow-card transition-colors", open ? "border-line-strong" : "border-line", hidden && "opacity-60")}>
      <div className="flex items-center gap-1 py-2 pr-2 pl-4">
        <button type="button" aria-expanded={open} onClick={() => onOpen(open ? null : id)} className="flex min-w-0 flex-1 items-center gap-2.5 rounded-md py-1.5 text-left">
          <ChevronDown aria-hidden="true" className={cn("size-[1.125rem] shrink-0 text-ink-faint transition-transform", !open && "-rotate-90")} />
          <span className="truncate text-[0.9375rem] font-bold text-ink">{title}</span>
          {count ? <span className="rounded-[3px] bg-neutral-soft px-2 py-0.5 text-[0.6875rem] font-bold text-neutral-ink">{count}</span> : null}
          {hidden ? <span className="text-[0.6875rem] font-semibold text-ink-faint">Hidden</span> : null}
        </button>
        {layout && sectionKey ? (
          <div className="flex shrink-0 items-center">
            <IconButton aria-label={`Move ${title} up`} variant="ghost" size="sm" disabled={index <= 0} onClick={() => layout.onMove(sectionKey, -1)}>
              <ArrowUp aria-hidden="true" />
            </IconButton>
            <IconButton aria-label={`Move ${title} down`} variant="ghost" size="sm" disabled={index < 0 || index >= layout.order.length - 1} onClick={() => layout.onMove(sectionKey, 1)}>
              <ArrowDown aria-hidden="true" />
            </IconButton>
            <Tooltip content={hidden ? "Show in the CV" : "Hide from the CV"}>
              <IconButton aria-label={hidden ? `Show ${title}` : `Hide ${title}`} variant="ghost" size="sm" onClick={() => layout.onToggle(sectionKey)}>
                {hidden ? <EyeOff aria-hidden="true" /> : <Eye aria-hidden="true" />}
              </IconButton>
            </Tooltip>
          </div>
        ) : null}
      </div>
      {open ? (
        <div className="space-y-4 border-t border-line p-4">
          {layout && sectionKey ? (
            <Text
              label="Section heading"
              value={layout.titles[sectionKey] ?? ""}
              onChange={(v) => layout.onTitle(sectionKey, v)}
              placeholder={sectionKey.startsWith("custom:") ? "Uses the section's own title" : STANDARD_SECTION_TITLES[sectionKey as SectionKind]}
            />
          ) : null}
          {children}
        </div>
      ) : null}
    </section>
  );
}

/** Reads an image file and returns a small square-ish JPEG data URL. */
async function readPhoto(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const max = 480;
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  return canvas.toDataURL("image/jpeg", 0.86);
}

/* ------------------------------------------------------------------ */
/* the editor                                                          */
/* ------------------------------------------------------------------ */

export function ContentEditor<T extends ResumeContent>({ value, onChange, layout, initialOpen = "contact" }: ContentEditorProps<T>) {
  const [open, setOpen] = useState<string | null>(initialOpen);
  const photoInput = useRef<HTMLInputElement>(null);
  const set = <K extends keyof ResumeContent>(key: K, next: ResumeContent[K]) => onChange((prev) => ({ ...prev, [key]: next }));
  const c = value.contact;
  const setContact = (patch: Partial<ResumeContent["contact"]>) => onChange((prev) => ({ ...prev, contact: { ...prev.contact, ...patch } }));

  const kinds: SectionKey[] = layout
    ? layout.order
    : ["summary", "experience", "education", "skills", "projects", "certifications", "languages", ...value.custom.map((s) => `custom:${s.id}` as SectionKey)];

  const card = (key: SectionKey, title: string, count: number | undefined, body: ReactNode) => (
    <SectionCard key={key} id={key} sectionKey={key} title={title} count={count} open={open === key} onOpen={setOpen} layout={layout}>
      {body}
    </SectionCard>
  );

  const renderSection = (key: SectionKey): ReactNode => {
    if (key.startsWith("custom:")) {
      const id = key.slice(7);
      const si = value.custom.findIndex((s) => s.id === id);
      const section = value.custom[si];
      if (!section) return null;
      const setSection = (patch: Partial<typeof section>) => set("custom", patchAt(value.custom, si, patch));
      return card(
        key,
        section.title || "Custom section",
        section.items.length,
        <>
          <div className="flex items-end gap-2">
            <Text label="Section title" value={section.title} onChange={(v) => setSection({ title: v })} placeholder="e.g. Awards, Publications, Volunteering" className="flex-1" />
            <Button variant="ghost" size="sm" onClick={() => set("custom", removeAt(value.custom, si))} className="text-gap-ink">
              Delete section
            </Button>
          </div>
          {section.items.map((item, i) => (
            <ItemCard
              key={item.id}
              title={item.heading}
              subtitle={item.date}
              actions={<RowActions index={i} count={section.items.length} label="item" onMove={(d) => setSection({ items: moveAt(section.items, i, d) })} onRemove={() => setSection({ items: removeAt(section.items, i) })} />}
            >
              <div className="grid gap-3 sm:grid-cols-2">
                <Text label="Heading" value={item.heading} onChange={(v) => setSection({ items: patchAt(section.items, i, { heading: v }) })} />
                <Text label="Date" value={item.date} onChange={(v) => setSection({ items: patchAt(section.items, i, { date: v }) })} placeholder="2024" />
              </div>
              <Text label="Subheading" value={item.subheading} onChange={(v) => setSection({ items: patchAt(section.items, i, { subheading: v }) })} />
              <BulletsEditor bullets={item.bullets} onChange={(b) => setSection({ items: patchAt(section.items, i, { bullets: b }) })} />
            </ItemCard>
          ))}
          <AddButton onClick={() => setSection({ items: [...section.items, { id: newId("ci"), heading: "", subheading: "", date: "", bullets: [] }] })}>Add item</AddButton>
        </>,
      );
    }

    switch (key as SectionKind) {
      case "summary":
        return card(
          key,
          "Summary",
          undefined,
          <Field label="Professional summary" labelAction={<RewriteButton text={value.summary} kind="summary" onApply={(t) => set("summary", t)} />}>
            <Textarea autoGrow minRows={4} value={value.summary} onChange={(e) => set("summary", e.target.value)} placeholder="2–4 sentences: who you are, what you are best at, and the results you deliver." className="text-[0.8125rem] leading-relaxed" />
          </Field>,
        );
      case "experience":
        return card(
          key,
          "Work experience",
          value.experience.length,
          <>
            {value.experience.map((x, i) => {
              const patch = (p: Partial<typeof x>) => set("experience", patchAt(value.experience, i, p));
              return (
                <ItemCard
                  key={x.id}
                  title={x.title}
                  subtitle={x.company}
                  actions={<RowActions index={i} count={value.experience.length} label="role" onMove={(d) => set("experience", moveAt(value.experience, i, d))} onRemove={() => set("experience", removeAt(value.experience, i))} />}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Text label="Job title" value={x.title} onChange={(v) => patch({ title: v })} />
                    <Text label="Employer" value={x.company} onChange={(v) => patch({ company: v })} />
                    <Text label="Start" value={x.startDate} onChange={(v) => patch({ startDate: v })} placeholder="Mar 2021" />
                    <Text label="End" value={x.endDate} onChange={(v) => patch({ endDate: v })} placeholder="Present" />
                  </div>
                  <Text label="Location" value={x.location} onChange={(v) => patch({ location: v })} />
                  <Field label="Intro line" optional>
                    <Textarea autoGrow minRows={1} value={x.description} onChange={(e) => patch({ description: e.target.value })} className="text-[0.8125rem] leading-relaxed" />
                  </Field>
                  <BulletsEditor label="Achievements" bullets={x.bullets} onChange={(b) => patch({ bullets: b })} />
                </ItemCard>
              );
            })}
            <AddButton onClick={() => set("experience", [...value.experience, { id: newId("exp"), title: "", company: "", location: "", startDate: "", endDate: "", description: "", bullets: [""] }])}>
              Add role
            </AddButton>
          </>,
        );
      case "education":
        return card(
          key,
          "Education",
          value.education.length,
          <>
            {value.education.map((x, i) => {
              const patch = (p: Partial<typeof x>) => set("education", patchAt(value.education, i, p));
              return (
                <ItemCard
                  key={x.id}
                  title={[x.degree, x.field].filter(Boolean).join(", ")}
                  subtitle={x.institution}
                  actions={<RowActions index={i} count={value.education.length} label="entry" onMove={(d) => set("education", moveAt(value.education, i, d))} onRemove={() => set("education", removeAt(value.education, i))} />}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Text label="Degree" value={x.degree} onChange={(v) => patch({ degree: v })} placeholder="BSc" />
                    <Text label="Field of study" value={x.field} onChange={(v) => patch({ field: v })} />
                    <Text label="Institution" value={x.institution} onChange={(v) => patch({ institution: v })} />
                    <Text label="Location" value={x.location} onChange={(v) => patch({ location: v })} />
                    <Text label="Start" value={x.startDate} onChange={(v) => patch({ startDate: v })} placeholder="2015" />
                    <Text label="End" value={x.endDate} onChange={(v) => patch({ endDate: v })} placeholder="2019" />
                  </div>
                  <BulletsEditor label="Details" bullets={x.details} onChange={(b) => patch({ details: b })} addLabel="Add detail" placeholder="Grade, honours, thesis, relevant coursework…" />
                </ItemCard>
              );
            })}
            <AddButton onClick={() => set("education", [...value.education, { id: newId("edu"), degree: "", field: "", institution: "", location: "", startDate: "", endDate: "", details: [] }])}>
              Add education
            </AddButton>
          </>,
        );
      case "skills":
        return card(
          key,
          "Skills",
          value.skills.reduce((n, g) => n + g.skills.length, 0),
          <>
            {value.skills.map((g, i) => (
              <div key={g.id} className="space-y-2 rounded-card border border-line bg-surface-soft p-3">
                <div className="flex items-end gap-1">
                  <Text label="Group name" value={g.name} onChange={(v) => set("skills", patchAt(value.skills, i, { name: v }))} placeholder="e.g. Tools, Languages, Methods" className="flex-1" />
                  <RowActions index={i} count={value.skills.length} label="group" onMove={(d) => set("skills", moveAt(value.skills, i, d))} onRemove={() => set("skills", removeAt(value.skills, i))} />
                </div>
                <TagInput label="Skills" values={g.skills} onChange={(s) => set("skills", patchAt(value.skills, i, { skills: s }))} />
              </div>
            ))}
            <AddButton onClick={() => set("skills", [...value.skills, { id: newId("skill"), name: "", skills: [] }])}>Add skill group</AddButton>
          </>,
        );
      case "projects":
        return card(
          key,
          "Projects",
          value.projects.length,
          <>
            {value.projects.map((x, i) => {
              const patch = (p: Partial<typeof x>) => set("projects", patchAt(value.projects, i, p));
              return (
                <ItemCard
                  key={x.id}
                  title={x.name}
                  subtitle={x.role}
                  actions={<RowActions index={i} count={value.projects.length} label="project" onMove={(d) => set("projects", moveAt(value.projects, i, d))} onRemove={() => set("projects", removeAt(value.projects, i))} />}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Text label="Project name" value={x.name} onChange={(v) => patch({ name: v })} />
                    <Text label="Your role" value={x.role} onChange={(v) => patch({ role: v })} />
                    <Text label="Start" value={x.startDate} onChange={(v) => patch({ startDate: v })} />
                    <Text label="End" value={x.endDate} onChange={(v) => patch({ endDate: v })} />
                  </div>
                  <Text label="Link" value={x.url} onChange={(v) => patch({ url: v })} placeholder="https://" />
                  <Field label="Description" optional>
                    <Textarea autoGrow minRows={1} value={x.description} onChange={(e) => patch({ description: e.target.value })} className="text-[0.8125rem] leading-relaxed" />
                  </Field>
                  <BulletsEditor bullets={x.bullets} onChange={(b) => patch({ bullets: b })} />
                  <TagInput label="Technologies" values={x.technologies} onChange={(t) => patch({ technologies: t })} />
                </ItemCard>
              );
            })}
            <AddButton onClick={() => set("projects", [...value.projects, { id: newId("proj"), name: "", role: "", url: "", startDate: "", endDate: "", description: "", bullets: [], technologies: [] }])}>
              Add project
            </AddButton>
          </>,
        );
      case "certifications":
        return card(
          key,
          "Certifications",
          value.certifications.length,
          <>
            {value.certifications.map((x, i) => {
              const patch = (p: Partial<typeof x>) => set("certifications", patchAt(value.certifications, i, p));
              return (
                <ItemCard
                  key={x.id}
                  title={x.name}
                  subtitle={x.issuer}
                  actions={<RowActions index={i} count={value.certifications.length} label="certification" onMove={(d) => set("certifications", moveAt(value.certifications, i, d))} onRemove={() => set("certifications", removeAt(value.certifications, i))} />}
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <Text label="Name" value={x.name} onChange={(v) => patch({ name: v })} />
                    <Text label="Issuer" value={x.issuer} onChange={(v) => patch({ issuer: v })} />
                    <Text label="Date" value={x.date} onChange={(v) => patch({ date: v })} />
                    <Text label="Credential ID" value={x.credentialId} onChange={(v) => patch({ credentialId: v })} />
                  </div>
                </ItemCard>
              );
            })}
            <AddButton onClick={() => set("certifications", [...value.certifications, { id: newId("cert"), name: "", issuer: "", date: "", credentialId: "", url: "" }])}>
              Add certification
            </AddButton>
          </>,
        );
      case "languages":
        return card(
          key,
          "Languages",
          value.languages.length,
          <>
            {value.languages.map((x, i) => (
              <div key={x.id} className="flex items-end gap-2">
                <Text label="Language" value={x.language} onChange={(v) => set("languages", patchAt(value.languages, i, { language: v }))} className="flex-1" />
                <Text label="Level" value={x.proficiency} onChange={(v) => set("languages", patchAt(value.languages, i, { proficiency: v }))} placeholder="Native, C1, Fluent…" className="flex-1" />
                <RowActions index={i} count={value.languages.length} label="language" onMove={(d) => set("languages", moveAt(value.languages, i, d))} onRemove={() => set("languages", removeAt(value.languages, i))} />
              </div>
            ))}
            <AddButton onClick={() => set("languages", [...value.languages, { id: newId("lang"), language: "", proficiency: "" }])}>Add language</AddButton>
          </>,
        );
      default:
        return null;
    }
  };

  return (
    <div className="space-y-3">
      <SectionCard id="contact" title="Name & contact" open={open === "contact"} onOpen={setOpen}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Text label="Full name" value={c.fullName} onChange={(v) => setContact({ fullName: v })} />
          <Field label="Headline" labelAction={<RewriteButton text={c.headline} kind="headline" onApply={(t) => setContact({ headline: t })} />}>
            <Input size="sm" value={c.headline} onChange={(e) => setContact({ headline: e.target.value })} placeholder="e.g. Senior Product Manager" />
          </Field>
          <Text label="Email" value={c.email} onChange={(v) => setContact({ email: v })} />
          <Text label="Phone" value={c.phone} onChange={(v) => setContact({ phone: v })} />
        </div>
        <Text label="Location" value={c.location} onChange={(v) => setContact({ location: v })} placeholder="City, Country" />
        <div className="space-y-2">
          <p className="text-[0.8125rem] font-semibold text-ink-soft">Links</p>
          {c.links.map((l, i) => (
            <div key={i} className="flex items-center gap-2">
              <Input size="sm" value={l.label} onChange={(e) => setContact({ links: patchAt(c.links, i, { label: e.target.value }) })} placeholder="LinkedIn" aria-label={`Link ${i + 1} label`} wrapperClassName="w-32 shrink-0" />
              <Input size="sm" value={l.url} onChange={(e) => setContact({ links: patchAt(c.links, i, { url: e.target.value }) })} placeholder="linkedin.com/in/you" aria-label={`Link ${i + 1} URL`} wrapperClassName="min-w-0 flex-1" />
              <IconButton aria-label={`Remove link ${i + 1}`} variant="ghost" size="sm" onClick={() => setContact({ links: removeAt(c.links, i) })}>
                <Trash2 aria-hidden="true" />
              </IconButton>
            </div>
          ))}
          <AddButton onClick={() => setContact({ links: [...c.links, { label: "", url: "" }] })}>Add link</AddButton>
        </div>
        <div className="flex items-center gap-3">
          {c.photo ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={c.photo} alt="" className="size-12 rounded-full border border-line object-cover" />
          ) : null}
          <input
            ref={photoInput}
            type="file"
            accept="image/png,image/jpeg,image/webp"
            className="sr-only"
            tabIndex={-1}
            aria-hidden="true"
            onChange={async (e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (!file) return;
              try {
                setContact({ photo: await readPhoto(file) });
              } catch {
                toast.error("That image could not be read.");
              }
            }}
          />
          <Button variant="secondary" size="sm" leadingIcon={<ImagePlus aria-hidden="true" />} onClick={() => photoInput.current?.click()}>
            {c.photo ? "Change photo" : "Add photo"}
          </Button>
          {c.photo ? (
            <Button variant="ghost" size="sm" onClick={() => setContact({ photo: undefined })}>
              Remove
            </Button>
          ) : (
            <span className="text-xs text-ink-faint">Optional — only shown by designs with a photo. Never sent to the AI.</span>
          )}
        </div>
      </SectionCard>

      {kinds.map(renderSection)}

      <Button
        variant="secondary"
        fullWidth
        leadingIcon={<Plus aria-hidden="true" />}
        onClick={() => {
          const id = newId("custom");
          onChange((prev) => ({ ...prev, custom: [...prev.custom, { id, title: "", items: [] }] }));
          setOpen(`custom:${id}`);
        }}
      >
        Add a custom section
      </Button>
    </div>
  );
}
