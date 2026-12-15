/**
 * Made-up applications for trying the tracker before there are real ones.
 * They are built in memory from a fixed list, are always shown with a
 * "sample data" label, and are never written to the store. Every company and
 * figure here is invented.
 */
import { applicationSchema, type Application, type ApplicationStatus } from "./types";
import { dayOf } from "./tracker";

interface Sample {
  company: string;
  title: string;
  location: string;
  source: string;
  /** Days before "now" it was sent; null for one not sent yet. */
  sentAgo: number | null;
  /** Status changes after applying: [status, days after applying]. */
  steps: Array<[ApplicationStatus, number]>;
  score: number;
  salary?: string;
  contact?: string;
  nextStep?: [string, number];
  logged?: boolean;
}

const SAMPLES: Sample[] = [
  { company: "Harbor & Vale", title: "Senior Data Analyst", location: "Rotterdam · Hybrid", source: "Referral", sentAgo: 38, steps: [["screening", 4], ["interview", 12], ["offer", 35]], score: 91, salary: "€72–78k", contact: "Mila Okafor, Head of Analytics", nextStep: ["Reply to the offer", 3] },
  { company: "Northwind Logistics", title: "Data Analyst", location: "Hamburg · On site", source: "LinkedIn", sentAgo: 21, steps: [["screening", 6], ["interview", 15]], score: 88, contact: "Jonas Reiter, Talent Partner", nextStep: ["Prepare for the second interview", 2] },
  { company: "Fernhill Energy", title: "Data Scientist", location: "Remote · EU", source: "Company site", sentAgo: 26, steps: [["screening", 9], ["interview", 20]], score: 77, nextStep: ["Send the case study", 5] },
  { company: "Tidewater Bank", title: "Risk Analyst", location: "Frankfurt · Hybrid", source: "LinkedIn", sentAgo: 30, steps: [["screening", 5], ["interview", 22]], score: 82 },
  { company: "Kestrel Health", title: "Product Analyst", location: "Berlin · Hybrid", source: "LinkedIn", sentAgo: 12, steps: [["screening", 7]], score: 84, contact: "Recruiting team" },
  { company: "Cloudly Freight", title: "BI Analyst", location: "Remote · EU", source: "Job board", sentAgo: 9, steps: [["screening", 6]], score: 86 },
  { company: "Lumen Retail", title: "Insights Analyst", location: "Amsterdam · Hybrid", source: "Company site", sentAgo: 0, steps: [], score: 90 },
  { company: "Quarry & Pine", title: "Analytics Engineer", location: "Remote · EU", source: "Referral", sentAgo: 2, steps: [], score: 87 },
  { company: "Saltmarsh Media", title: "Data Analyst", location: "Copenhagen · On site", source: "LinkedIn", sentAgo: 5, steps: [], score: 80 },
  { company: "Ironbridge Rail", title: "Operations Analyst", location: "Vienna · Hybrid", source: "Job board", sentAgo: 7, steps: [], score: 78 },
  { company: "Meadowlark Insurance", title: "Pricing Analyst", location: "Zurich · Hybrid", source: "Company site", sentAgo: 11, steps: [], score: 83 },
  { company: "Brightline Rail", title: "Analytics Engineer", location: "Munich · Hybrid", source: "LinkedIn", sentAgo: 16, steps: [], score: 79 },
  { company: "Copperfield Labs", title: "Data Analyst", location: "Remote · EU", source: "Job board", sentAgo: 19, steps: [], score: 74 },
  { company: "Greyfriars Trust", title: "Reporting Analyst", location: "Dublin · On site", source: "Company site", sentAgo: 23, steps: [], score: 72 },
  { company: "Ostrava Systems", title: "BI Developer", location: "Prague · Hybrid", source: "LinkedIn", sentAgo: 27, steps: [], score: 76 },
  { company: "Larkspur Foods", title: "Supply Analyst", location: "Lyon · On site", source: "Job board", sentAgo: 34, steps: [], score: 70 },
  { company: "Pennine Water", title: "Data Analyst", location: "Leeds · Hybrid", source: "Company site", sentAgo: 44, steps: [["screening", 8]], score: 81 },
  { company: "Printworks", title: "Reporting Analyst", location: "Antwerp · On site", source: "Job board", sentAgo: 33, steps: [["rejected", 27]], score: 71 },
  { company: "Halcyon Travel", title: "Revenue Analyst", location: "Lisbon · Hybrid", source: "LinkedIn", sentAgo: 49, steps: [["screening", 5], ["rejected", 16]], score: 75 },
  { company: "Vantage Motors", title: "Data Analyst", location: "Stuttgart · On site", source: "Company site", sentAgo: 58, steps: [["screening", 9], ["interview", 21], ["rejected", 33]], score: 85 },
  { company: "Easton Mills", title: "Analyst", location: "Ghent · On site", source: "Job board", sentAgo: 63, steps: [["rejected", 12]], score: 66 },
  { company: "Juniper Pay", title: "Product Analyst", location: "Remote · EU", source: "Referral", sentAgo: 70, steps: [["screening", 3], ["interview", 10], ["withdrawn", 18]], score: 89 },
  { company: "Blue Heron Studio", title: "Insights Analyst", location: "Oslo · Hybrid", source: "LinkedIn", sentAgo: 76, steps: [["rejected", 20]], score: 69, logged: true },
  { company: "Alderwood Health", title: "Data Analyst", location: "Utrecht · Hybrid", source: "Company site", sentAgo: 81, steps: [["screening", 11], ["rejected", 24]], score: 73, logged: true },
  { company: "Marlowe & Finch", title: "Senior Analyst", location: "London · Hybrid", source: "Referral", sentAgo: null, steps: [], score: 92 },
  { company: "Tessellate AI", title: "Analytics Lead", location: "Remote · EU", source: "LinkedIn", sentAgo: null, steps: [], score: 68 },
];

/** A fixed set of invented applications, dated back from `now`. The same `now` always gives the same set. */
export function sampleApplications(now: number): Application[] {
  const at = (daysAgo: number, hour = 10) => {
    const d = new Date(now);
    d.setHours(hour, 0, 0, 0);
    d.setDate(d.getDate() - daysAgo);
    return d.toISOString();
  };
  return SAMPLES.map((s, i) => {
    const sent = s.sentAgo !== null;
    const created = at((s.sentAgo ?? 1) + 1, 9);
    const history = [{ at: created, status: "draft" as ApplicationStatus, note: "" }];
    let status: ApplicationStatus = i === SAMPLES.length - 1 ? "draft" : "ready";
    if (sent) {
      history.push({ at: at(s.sentAgo!), status: "applied", note: "" });
      status = "applied";
      for (const [next, after] of s.steps) {
        history.push({ at: at(Math.max(0, s.sentAgo! - after), 14), status: next, note: "" });
        status = next;
      }
    } else if (status === "ready") {
      history.push({ at: at(0, 8), status: "ready", note: "" });
    }
    const nextOn = s.nextStep ? dayOf(new Date(now).setDate(new Date(now).getDate() + s.nextStep[1])) : null;
    return applicationSchema.parse({
      id: `sample-${i + 1}`,
      createdAt: created,
      updatedAt: history[history.length - 1].at,
      status,
      origin: s.logged ? "logged" : "tailored",
      job: {},
      analysis: { title: s.title, company: s.company, location: s.location },
      resume: {},
      baselineScore: s.score - 14,
      history,
      tracking: {
        appliedOn: sent ? dayOf(at(s.sentAgo!)) : null,
        source: s.source,
        contact: s.contact ?? "",
        salary: s.salary ?? "",
        nextStep: s.nextStep?.[0] ?? "",
        nextStepOn: nextOn,
      },
    });
  });
}

/** The match score shown for a sample, since samples have no documents to score. */
export function sampleScore(id: string): number | null {
  const index = Number(/^sample-(\d+)$/.exec(id)?.[1]);
  return Number.isInteger(index) && SAMPLES[index - 1] ? SAMPLES[index - 1].score : null;
}
