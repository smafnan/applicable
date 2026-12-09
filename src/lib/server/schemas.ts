/** Request bodies of the AI routes. The photo is dropped here; contact details are removed before any prompt is built. */
import { z } from "zod";
import { SECTION_KINDS, generationOptionsSchema, jobAnalysisSchema, keywordMatchSchema, masterProfileSchema, resumeDocSchema } from "@/lib/types";

const profile = masterProfileSchema.transform((p) => ({ ...p, contact: { ...p.contact, photo: undefined } }));
const resume = resumeDocSchema.transform((r) => ({ ...r, contact: { ...r.contact, photo: undefined } }));

export const matchRequest = z.object({ profile, analysis: jobAnalysisSchema });

export const tailorRequest = z.object({
  profile,
  analysis: jobAnalysisSchema,
  matches: z.array(keywordMatchSchema),
  options: generationOptionsSchema,
  designContent: z
    .object({ sectionOrder: z.array(z.enum(SECTION_KINDS)).default([]), sectionTitles: z.record(z.string(), z.string()).default({}) })
    .optional(),
});

export const coverLetterRequest = z.object({
  profile,
  analysis: jobAnalysisSchema,
  matches: z.array(keywordMatchSchema),
  resume,
  options: generationOptionsSchema,
});

export const rewriteRequest = z.object({
  text: z.string().max(6000),
  kind: z.enum(["bullet", "summary", "paragraph", "headline"]),
  instruction: z.string().max(600).default(""),
  jobTitle: z.string().max(200).default(""),
  keywords: z.array(z.string().max(80)).max(60).default([]),
  factsContext: z.string().max(30_000).default(""),
  language: z.string().max(12).optional(),
});
