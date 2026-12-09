import { defaultSectionOrder } from "@/lib/resume";
import type { ResumeDoc, SectionKey } from "@/lib/types";

/**
 * The CV's sections in the order the editor lists them: the saved order
 * (without duplicates or keys of deleted custom sections), then any section
 * it does not mention yet, such as a custom section added since.
 */
export function fullSectionOrder(resume: Pick<ResumeDoc, "custom" | "sectionOrder">): SectionKey[] {
  const all = defaultSectionOrder(resume);
  const valid = new Set<SectionKey>(all);
  const kept = resume.sectionOrder.filter((key, i, arr) => valid.has(key) && arr.indexOf(key) === i);
  return [...kept, ...all.filter((key) => !kept.includes(key))];
}

const sameKeys = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((key, i) => key === b[i]);

/**
 * The CV with its saved order equal to what the editor shows. The preview,
 * the exports and the ATS score only render sections listed in
 * `sectionOrder`, so a custom section missing from it would be left out.
 */
export function withFullSectionOrder(resume: ResumeDoc): ResumeDoc {
  const order = fullSectionOrder(resume);
  return sameKeys(order, resume.sectionOrder) ? resume : { ...resume, sectionOrder: order };
}

/**
 * Keeps a tailored CV's section settings in step with its custom sections
 * after an edit: a new custom section is added to the order (at the end, as
 * the editor shows it) and a deleted one is removed from the order, the
 * hidden list and the heading overrides.
 */
export function syncCustomSections(prev: ResumeDoc, next: ResumeDoc): ResumeDoc {
  if (next.custom === prev.custom) return next;
  const ids = (doc: ResumeDoc) => doc.custom.map((section) => section.id).join("\n");
  if (ids(prev) === ids(next)) return next;
  const valid = new Set<string>(defaultSectionOrder(next));
  const sectionTitles = Object.fromEntries(Object.entries(next.sectionTitles).filter(([key]) => valid.has(key)));
  return {
    ...next,
    sectionOrder: fullSectionOrder(next),
    hiddenSections: next.hiddenSections.filter((key) => valid.has(key)),
    sectionTitles,
  };
}
