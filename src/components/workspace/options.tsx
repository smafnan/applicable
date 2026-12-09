"use client";

import { Field, SegmentedControl, Select, Switch, Textarea } from "@/components/ui";
import type { GenerationOptions } from "@/lib/types";

const TONES = [
  { value: "professional", label: "Professional", description: "Polished and measured" },
  { value: "confident", label: "Confident", description: "Assertive, results-first" },
  { value: "warm", label: "Warm", description: "Personable and human" },
  { value: "direct", label: "Direct", description: "Plain and to the point" },
] as const;

/** The per-application drafting options (tone, length, spelling, extra instructions). */
export function OptionsForm({ value, onChange, showLetterToggle = true }: { value: GenerationOptions; onChange: (next: GenerationOptions) => void; showLetterToggle?: boolean }) {
  const set = (patch: Partial<GenerationOptions>) => onChange({ ...value, ...patch });
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Tone">
          <Select value={value.tone} onValueChange={(v) => set({ tone: v })} options={TONES} />
        </Field>
        <Field label="Spelling">
          <Select
            value={value.spelling}
            onValueChange={(v) => set({ spelling: v })}
            options={[
              { value: "auto", label: "Match the posting" },
              { value: "uk", label: "British (UK)" },
              { value: "us", label: "American (US)" },
            ]}
          />
        </Field>
      </div>
      <Field label="CV length" labelFor="group">
        <SegmentedControl
          aria-label="CV length"
          layout="fill"
          value={value.resumeLength}
          onValueChange={(v) => set({ resumeLength: v })}
          options={[
            { value: "auto", label: "Auto" },
            { value: "one-page", label: "1 page" },
            { value: "two-page", label: "2 pages" },
          ]}
        />
      </Field>
      {showLetterToggle ? <Switch checked={value.includeCoverLetter} onCheckedChange={(v) => set({ includeCoverLetter: v })} label="Write a cover letter" description="Drafted against the tailored CV, so the two agree." /> : null}
      {value.includeCoverLetter || !showLetterToggle ? (
        <Field label="Cover letter length" labelFor="group">
          <SegmentedControl
            aria-label="Cover letter length"
            layout="fill"
            value={value.coverLength}
            onValueChange={(v) => set({ coverLength: v })}
            options={[
              { value: "short", label: "Short" },
              { value: "standard", label: "Standard" },
              { value: "detailed", label: "Detailed" },
            ]}
          />
        </Field>
      ) : null}
      <Field label="Anything to emphasise?" optional hint="E.g. “highlight my fintech work”, “I’m relocating to Berlin in March”, “keep it to one page”.">
        <Textarea autoGrow minRows={2} value={value.focus} onChange={(e) => set({ focus: e.target.value })} />
      </Field>
    </div>
  );
}
