/**
 * Deterministic truthfulness checks: compares a generated CV or cover letter
 * with the candidate's profile and flags anything the profile does not back.
 *   changed_fact      – employer, title, dates, degree… differ from the profile
 *   unverified_metric – a number that appears nowhere in the profile
 *   unsupported_skill – a skill or job keyword the profile does not show
 */
import type { CoverLetter, IntegrityFlag, JobKeyword, KeywordMatch, MasterProfile, ResumeDoc } from "@/lib/types";
import { findKeyword, indexText, samePhrase, type TextIndex } from "./match";
import { tokenizeDetailed } from "./normalize";
import { profileToPlainText } from "./text";

export interface IntegrityOptions {
  keywords?: JobKeyword[];
  matches?: KeywordMatch[];
  /** Year used for "Present"; injectable for tests. */
  currentYear?: number;
}

interface Fragment {
  location: string;
  text: string;
}

type Flag = Omit<IntegrityFlag, "id" | "source" | "dismissed">;

function hash(s: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function finish(flags: Flag[]): IntegrityFlag[] {
  const seen = new Set<string>();
  const out: IntegrityFlag[] = [];
  for (const f of flags) {
    const id = `flag_${hash(`${f.type}|${f.location}|${f.text}`)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ ...f, id, source: "deterministic", dismissed: false });
  }
  const rank = { high: 0, medium: 1, low: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/* ------------------------------ numbers ----------------------------- */

interface Num {
  value: number;
  kind: "plain" | "pct" | "x";
  raw: string;
  index: number;
  end: number;
  /** No currency, unit, multiplier or "+". */
  bare: boolean;
  years: boolean;
}

const NUM_RE = /([$€£¥₹]\s?)?(\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?)(\s?%|\s?percent\b|\s?pct\b|k\b|mm\b|m\b|bn\b|b\b|x\b|\s(?:thousand|million|billion|trillion)\b)?(\+)?/giu;
const MULT: Record<string, number> = { k: 1e3, thousand: 1e3, m: 1e6, mm: 1e6, million: 1e6, b: 1e9, bn: 1e9, billion: 1e9, trillion: 1e12 };
const WORD_NUMS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
  thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, dozen: 12,
};

export function extractNumbers(text: string): Num[] {
  const out: Num[] = [];
  for (const m of text.matchAll(NUM_RE)) {
    const index = m.index ?? 0;
    const end = index + m[0].length;
    const before = index > 0 ? text[index - 1] : " ";
    const after = end < text.length ? text[end] : " ";
    const tail = text.slice(end, end + 12).toLowerCase();
    // glued to letters or part of a code / date / ratio: B2B, v2, P95, 3D, 2nd, 24/7, 12/2020
    if (/[\p{L}\p{N}_.#/@]/u.test(before) && !m[1]) continue;
    if (/[\p{L}\p{N}_/]/u.test(after)) continue;
    if (before === "-" && index > 1 && /[\p{L}]/u.test(text[index - 2])) continue; // "ISO-27001", "COVID-19"
    const digits = m[2].replace(/,/g, "");
    if (digits === "360" && /^[\s-]*(°|degree|review|feedback|view)/.test(tail)) continue;
    const suffix = (m[3] ?? "").trim().toLowerCase();
    const kind: Num["kind"] = suffix === "%" || suffix === "percent" || suffix === "pct" ? "pct" : suffix === "x" ? "x" : "plain";
    const value = parseFloat(digits) * (MULT[suffix] ?? 1);
    if (!Number.isFinite(value)) continue;
    out.push({
      value,
      kind,
      raw: m[0].trim(),
      index,
      end,
      bare: !m[1] && !suffix && !m[4],
      years: /^\s?\+?\s?(years?|yrs?)\b/.test(m[4] ? `+${tail}` : tail) || /^\s?-?(years?|yrs?)\b/.test(tail),
    });
  }
  return out;
}

interface Known {
  plain: Set<number>;
  pct: Set<number>;
  x: Set<number>;
  spanYears: number;
}

function knownNumbers(profile: MasterProfile, text: string, currentYear: number): Known {
  const known: Known = { plain: new Set(), pct: new Set(), x: new Set(), spanYears: 0 };
  for (const n of extractNumbers(text)) {
    known[n.kind].add(n.value);
    if (n.kind !== "plain") known.plain.add(n.value);
  }
  for (const w of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    const v = WORD_NUMS[w];
    if (v !== undefined) known.plain.add(v);
  }
  let first = Infinity;
  let last = -Infinity;
  for (const x of profile.experience) {
    for (const d of [x.startDate, x.endDate]) {
      for (const y of d.match(/\b(?:19|20)\d{2}\b/g) ?? []) {
        first = Math.min(first, +y);
        last = Math.max(last, +y);
      }
      if (/present|current|now|today|ongoing/i.test(d) || (d === x.endDate && !d.trim() && x.startDate.trim())) last = Math.max(last, currentYear);
    }
  }
  if (Number.isFinite(first) && Number.isFinite(last)) known.spanYears = Math.max(0, last - first);
  return known;
}

/** A capitalised name right before a bare number makes it part of the name: "Python 3", "Fortune 500". */
function isNamePart(text: string, n: Num): boolean {
  if (!n.bare) return false;
  const head = text.slice(0, n.index);
  const m = head.match(/(^|[\s(])([\p{Lu}][\p{L}\p{N}.+#-]*)\s$/u);
  if (!m) return false;
  const wordStart = head.length - m[2].length - 1;
  const lead = head.slice(0, wordStart).trimEnd();
  return lead.length > 0 && !/[.!?:;•\n-]$/.test(lead);
}

function numberFlags(fragments: Fragment[], known: Known): Flag[] {
  const flags: Flag[] = [];
  for (const f of fragments) {
    for (const n of extractNumbers(f.text)) {
      if (known[n.kind].has(n.value) || (n.kind === "x" && known.plain.has(n.value))) continue;
      if (n.years && n.kind === "plain") {
        if (known.spanYears > 0 && n.value <= known.spanYears + 1) continue;
        flags.push({
          severity: "high",
          type: "unverified_metric",
          location: f.location,
          text: n.raw,
          reason: known.spanYears > 0
            ? `“${n.raw} years” is more than the ${known.spanYears} years your profile's dates cover.`
            : `“${n.raw} years” can't be checked: your profile has no dated experience.`,
          suggestion: "Correct the number of years or add the missing roles and dates to your profile.",
        });
        continue;
      }
      if (isNamePart(f.text, n)) continue;
      const small = n.bare && n.value <= 10 && Number.isInteger(n.value);
      const strong = n.kind !== "plain" || !n.bare || n.value >= 1000;
      flags.push({
        severity: small ? "low" : strong ? "high" : "medium",
        type: "unverified_metric",
        location: f.location,
        text: n.raw,
        reason: `The figure “${n.raw}” does not appear anywhere in your profile.`,
        suggestion: "Keep it only if it is accurate; otherwise correct or remove it. Add real figures to your profile so they can be used with confidence.",
      });
    }
  }
  return flags;
}

/* ------------------------------- facts ------------------------------ */

const norm = (s: string) =>
  s
    .normalize("NFKC")
    .replace(/[‐-―−]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/\s+/g, " ")
    .replace(/[\s.,;:]+$/g, "")
    .trim()
    .toLowerCase();

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** Canonical form of a date string, so "January 2020", "Jan 2020" and "01/2020" compare equal. */
export function dateKey(date: string): string {
  const d = norm(date);
  if (!d) return "";
  if (/present|current|now|today|ongoing/.test(d)) return "present";
  const year = d.match(/\b(?:19|20)\d{2}\b/)?.[0];
  if (!year) return d;
  let month = "";
  const word = d.match(/\p{L}{3,}/u)?.[0]?.slice(0, 3);
  if (word && MONTHS.includes(word)) month = String(MONTHS.indexOf(word) + 1);
  else {
    const m = d.replace(year, " ").match(/\b(\d{1,2})\b/);
    if (m && +m[1] >= 1 && +m[1] <= 12) month = String(+m[1]);
  }
  return month ? `${year}-${month}` : year;
}

function factFlags(resume: ResumeDoc, profile: MasterProfile): Flag[] {
  const flags: Flag[] = [];
  const changed = (location: string, field: string, now: string, was: string, isDate = false) => {
    const same = isDate ? dateKey(now) === dateKey(was) : norm(now) === norm(was);
    if (same) return;
    flags.push({
      severity: "high",
      type: "changed_fact",
      location,
      text: now || "(empty)",
      reason: `${field} differs from your profile (“${was || "empty"}”).`,
      suggestion: `Restore “${was}”, or update your profile if the profile is the one that is wrong.`,
    });
  };
  const unknown = (location: string, text: string, what: string) =>
    flags.push({
      severity: "high",
      type: "changed_fact",
      location,
      text,
      reason: `This ${what} is not in your profile.`,
      suggestion: `Remove it, or add the ${what} to your profile first.`,
    });

  if (norm(profile.contact.fullName)) changed("Contact", "Name", resume.contact.fullName, profile.contact.fullName);
  if (norm(profile.contact.email)) changed("Contact", "Email", resume.contact.email, profile.contact.email);
  if (norm(profile.contact.phone)) changed("Contact", "Phone", resume.contact.phone, profile.contact.phone);

  for (const x of resume.experience) {
    const p = profile.experience.find((e) => e.id === x.id) ?? profile.experience.find((e) => norm(e.company) === norm(x.company) && norm(e.title) === norm(x.title));
    const loc = `Work Experience › ${x.company || x.title || "role"}`;
    if (!p) {
      unknown(loc, [x.title, x.company].filter(Boolean).join(", "), "role");
      continue;
    }
    changed(loc, "Job title", x.title, p.title);
    changed(loc, "Employer", x.company, p.company);
    changed(loc, "Start date", x.startDate, p.startDate, true);
    changed(loc, "End date", x.endDate, p.endDate, true);
  }
  for (const x of resume.education) {
    const p = profile.education.find((e) => e.id === x.id) ?? profile.education.find((e) => norm(e.institution) === norm(x.institution) && norm(e.degree) === norm(x.degree));
    const loc = `Education › ${x.institution || x.degree || "entry"}`;
    if (!p) {
      unknown(loc, [x.degree, x.institution].filter(Boolean).join(", "), "qualification");
      continue;
    }
    changed(loc, "Degree", x.degree, p.degree);
    changed(loc, "Field of study", x.field, p.field);
    changed(loc, "Institution", x.institution, p.institution);
    changed(loc, "Start date", x.startDate, p.startDate, true);
    changed(loc, "End date", x.endDate, p.endDate, true);
  }
  for (const x of resume.certifications) {
    const p = profile.certifications.find((e) => e.id === x.id) ?? profile.certifications.find((e) => norm(e.name) === norm(x.name));
    const loc = `Certifications › ${x.name || "entry"}`;
    if (!p) {
      unknown(loc, x.name, "certification");
      continue;
    }
    changed(loc, "Certification name", x.name, p.name);
    changed(loc, "Issuer", x.issuer, p.issuer);
    changed(loc, "Date", x.date, p.date, true);
  }
  for (const x of resume.projects) {
    const p = profile.projects.find((e) => e.id === x.id) ?? profile.projects.find((e) => norm(e.name) === norm(x.name));
    if (!p) unknown(`Projects › ${x.name || "project"}`, x.name, "project");
    else changed(`Projects › ${x.name}`, "Project name", x.name, p.name);
  }
  for (const x of resume.languages) {
    const p = profile.languages.find((e) => e.id === x.id) ?? profile.languages.find((e) => norm(e.language) === norm(x.language));
    if (!p) unknown("Languages", x.language, "language");
    else changed("Languages", `${p.language} level`, x.proficiency, p.proficiency);
  }
  return flags;
}

/* ------------------------------- skills ----------------------------- */

interface SkillContext {
  profileIdx: TextIndex;
  families: Set<string>;
  confirmed: string[];
  keywords: JobKeyword[];
  status: Map<string, string>;
}

const family = (stemmed: string) => (stemmed.length >= 6 ? stemmed.slice(0, 5) : stemmed);
const SKILL_STOP = new Set(["and", "or", "of", "the", "a", "an", "in", "for", "to", "with", "on", "skills", "skill"]);

function skillContext(profile: MasterProfile, profileText: string, opts: IntegrityOptions): SkillContext {
  const profileIdx = indexText(profileText);
  return {
    profileIdx,
    families: new Set(profileIdx.toks.map((t) => family(t.stem))),
    confirmed: profile.confirmedSkills,
    keywords: opts.keywords ?? [],
    status: new Map((opts.matches ?? []).map((m) => [m.keywordId, m.status])),
  };
}

function skillFlags(resume: ResumeDoc, ctx: SkillContext): Flag[] {
  const flags: Flag[] = [];
  for (const group of resume.skills) {
    for (const skill of group.skills) {
      const s = skill.trim();
      if (!s) continue;
      if (findKeyword(ctx.profileIdx, { term: s }).count > 0) continue;
      if (ctx.confirmed.some((c) => samePhrase(c, s))) continue;
      const kw = ctx.keywords.find((k) => findKeyword(s, k).count > 0);
      const st = kw ? (ctx.status.get(kw.id) ?? "missing") : null;
      if (kw && st !== "missing") continue;
      const location = `Skills${group.name ? ` › ${group.name}` : ""}`;
      if (kw) {
        flags.push({
          severity: "high",
          type: "unsupported_skill",
          location,
          text: s,
          reason: `The posting asks for “${kw.term}”, but nothing in your profile shows it.`,
          suggestion: "Remove it, or mark “I have this” on the keyword if you genuinely do.",
        });
        continue;
      }
      const toks = tokenizeDetailed(s).filter((t) => !SKILL_STOP.has(t.norm));
      if (toks.length > 1 && toks.every((t) => ctx.families.has(family(t.stem)))) continue;
      flags.push({
        severity: "medium",
        type: "unsupported_skill",
        location,
        text: s,
        reason: "This skill is not mentioned in your profile.",
        suggestion: "Keep it only if you really have it, and add it to your profile so it is treated as verified.",
      });
    }
  }
  return flags;
}

function gapFlags(fragments: Fragment[], ctx: SkillContext): Flag[] {
  const flags: Flag[] = [];
  const gaps = ctx.keywords.filter((k) => (ctx.status.get(k.id) ?? "missing") === "missing");
  if (gaps.length === 0 || ctx.status.size === 0) return flags;
  for (const f of fragments) {
    if (!f.text.trim()) continue;
    const idx = indexText(f.text);
    for (const k of gaps) {
      if (findKeyword(idx, k).count === 0) continue;
      // Deterministic matching said the profile lacks it; double-check against the profile itself.
      if (findKeyword(ctx.profileIdx, k).count > 0) continue;
      const soft = k.category === "soft_skill" || k.category === "responsibility" || k.category === "qualification";
      flags.push({
        severity: soft ? "medium" : "high",
        type: "unsupported_skill",
        location: f.location,
        text: k.term,
        reason: `“${k.term}” is a job keyword your profile does not support, yet it is used here.`,
        suggestion: "Rewrite without it, or mark “I have this” on the keyword if you genuinely do.",
      });
    }
  }
  return flags;
}

/* ------------------------------ public ------------------------------ */

function resumeFragments(resume: ResumeDoc): Fragment[] {
  const out: Fragment[] = [
    { location: "Headline", text: resume.contact.headline },
    { location: "Summary", text: resume.summary },
  ];
  for (const x of resume.experience) {
    const base = `Work Experience › ${x.company || x.title || "role"}`;
    if (x.description.trim()) out.push({ location: `${base} › description`, text: x.description });
    x.bullets.forEach((b, i) => out.push({ location: `${base} › bullet ${i + 1}`, text: b }));
  }
  for (const p of resume.projects) {
    const base = `Projects › ${p.name || "project"}`;
    if (p.description.trim()) out.push({ location: `${base} › description`, text: p.description });
    p.bullets.forEach((b, i) => out.push({ location: `${base} › bullet ${i + 1}`, text: b }));
  }
  for (const e of resume.education) {
    e.details.forEach((d, i) => out.push({ location: `Education › ${e.institution || e.degree || "entry"} › detail ${i + 1}`, text: d }));
  }
  for (const s of resume.custom) {
    for (const item of s.items) {
      item.bullets.forEach((b, i) => out.push({ location: `${s.title || "Section"} › ${item.heading || "item"} › bullet ${i + 1}`, text: b }));
    }
  }
  return out.filter((f) => f.text.trim());
}

export function checkIntegrity(resume: ResumeDoc, profile: MasterProfile, opts: IntegrityOptions = {}): IntegrityFlag[] {
  const profileText = profileToPlainText(profile);
  const known = knownNumbers(profile, profileText, opts.currentYear ?? new Date().getFullYear());
  const ctx = skillContext(profile, profileText, opts);
  const fragments = resumeFragments(resume);
  return finish([
    ...factFlags(resume, profile),
    ...numberFlags(fragments, known),
    ...skillFlags(resume, ctx),
    ...gapFlags(fragments, ctx),
  ]);
}

export function checkCoverLetterIntegrity(letter: CoverLetter, profile: MasterProfile, opts: IntegrityOptions = {}): IntegrityFlag[] {
  const profileText = profileToPlainText(profile);
  const known = knownNumbers(profile, profileText, opts.currentYear ?? new Date().getFullYear());
  const ctx = skillContext(profile, profileText, opts);
  const fragments = letter.paragraphs
    .map((text, i) => ({ location: `Cover letter › paragraph ${i + 1}`, text }))
    .filter((f) => f.text.trim());
  return finish([...numberFlags(fragments, known), ...gapFlags(fragments, ctx)]);
}
