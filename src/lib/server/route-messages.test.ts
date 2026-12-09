/**
 * What each AI route says when the model's answer is cut off, the input is too
 * long for the model, or the model declines. The routes run for real; only the
 * Claude API is replaced by a fake fetch.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { POST as coverLetter } from "@/app/api/cover-letter/route";
import { POST as analyzeDesign } from "@/app/api/design/analyze/route";
import { POST as analyzeJob } from "@/app/api/job/analyze/route";
import { POST as match } from "@/app/api/match/route";
import { POST as parseProfile } from "@/app/api/profile/parse/route";
import { POST as rewrite } from "@/app/api/rewrite/route";
import { POST as tailor } from "@/app/api/tailor/route";
import { emptyProfile, profileToResume } from "@/lib/resume";
import { generationOptionsSchema, jobAnalysisSchema, jobKeywordSchema } from "@/lib/types";

const KEY = { "x-anthropic-key": "sk-ant-fake-0000000000000000000000000000000000" };

type Reply = "cut-off" | "too-long" | "refusal";

/** A fake Claude API that answers every request the same way. */
function claude(reply: Reply) {
  const calls: unknown[] = [];
  const fetchImpl = async (_url: string | URL | Request, init?: RequestInit) => {
    calls.push(init?.body);
    if (reply === "too-long") {
      const error = { type: "error", error: { type: "invalid_request_error", message: "prompt is too long: 250000 tokens > 200000 maximum" } };
      return new Response(JSON.stringify(error), { status: 400, headers: { "content-type": "application/json" } });
    }
    const events = [
      { type: "message_start", message: { id: "msg_1", type: "message", role: "assistant", model: "claude-opus-5-5", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 10, output_tokens: 1 } } },
      { type: "content_block_start", index: 0, content_block: { type: "text", text: "" } },
      { type: "content_block_delta", index: 0, delta: { type: "text_delta", text: '{"title": "Anal' } },
      { type: "content_block_stop", index: 0 },
      { type: "message_delta", delta: { stop_reason: reply === "cut-off" ? "max_tokens" : "refusal", stop_sequence: null }, usage: { output_tokens: 20 } },
      { type: "message_stop" },
    ];
    const body = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    return new Response(body, { status: 200, headers: { "content-type": "text/event-stream" } });
  };
  vi.stubGlobal("fetch", fetchImpl);
  return calls;
}

afterEach(() => {
  vi.unstubAllGlobals();
});

function post(path: string, body: BodyInit, headers: Record<string, string> = {}): Request {
  return new Request(`http://localhost:3000${path}`, { method: "POST", body, headers: { host: "localhost:3000", ...KEY, ...headers } });
}
const json = (path: string, body: unknown) => post(path, JSON.stringify(body), { "content-type": "application/json" });

/** The error event at the end of a streamed answer. */
async function streamedError(res: Response): Promise<unknown> {
  expect(res.headers.get("content-type")).toContain("ndjson");
  const events = (await res.text())
    .trim()
    .split("\n")
    .map((line) => JSON.parse(line) as { type: string; code?: string; message?: string });
  const last = events.at(-1);
  expect(last?.type).toBe("error");
  return { code: last?.code, message: last?.message };
}

const POSTING = "Senior Data Analyst at Northwind Health. You will build dashboards in SQL and Python, and explain results to product teams.";
const CV = "Priya Raman\nSenior Data Analyst\nExperience: Built dashboards in SQL and Python for clinics. Explained results to product teams.";
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0]);
const profile = { ...emptyProfile(), contact: { ...emptyProfile().contact, fullName: "Priya Raman" }, summary: "Analyst." };
const analysis = jobAnalysisSchema.parse({ title: "Senior Data Analyst", keywords: [jobKeywordSchema.parse({ id: "k1", term: "stakeholder management", category: "soft_skill" })] });
const options = generationOptionsSchema.parse({});

const routes: Record<string, () => Promise<Response>> = {
  "job analysis": () => analyzeJob(json("/api/job/analyze", { text: POSTING })),
  "CV import": () => parseProfile(json("/api/profile/parse", { text: CV })),
  "design analysis": () => {
    const form = new FormData();
    form.set("file", new File([PNG], "sample.png", { type: "image/png" }));
    return analyzeDesign(post("/api/design/analyze", form));
  },
  rewrite: () => rewrite(json("/api/rewrite", { text: "Built dashboards in SQL.", kind: "bullet" })),
  tailoring: () => tailor(json("/api/tailor", { profile, analysis, matches: [], options })),
  "cover letter": () => coverLetter(json("/api/cover-letter", { profile, analysis, matches: [], resume: profileToResume(profile), options })),
  "keyword matching": () => match(json("/api/match", { profile, analysis })),
};

const PROFILE_AND_JOB = {
  "cut-off": "The response was cut off because the input is very long. Shorten the job description or your profile and try again.",
  "too-long": "The input is too long for the AI model. Shorten the job description or your profile and try again.",
  refusal: "The AI declined this request. Check the pasted text for anything unusual and try again.",
};

const expected: Record<string, Record<Reply, string>> = {
  "job analysis": {
    "cut-off": "The response was cut off because the posting is very long. Paste just the job description, without the rest of the page, and try again.",
    "too-long": "The posting is too long for the AI model. Paste just the job description, without the rest of the page, and try again.",
    refusal: "The AI declined to read this posting. Check it for anything unusual and try again.",
  },
  "CV import": {
    "cut-off": "This CV is too long to read in one go. Try a shorter file, or paste just the main sections.",
    "too-long": "This CV is too long for the AI model. Try a shorter file, or paste just the main sections.",
    refusal: "The AI declined to read this CV. Check it for anything unusual and try again.",
  },
  "design analysis": {
    "cut-off": "This sample is too long to analyse in one go. Try a single-page sample, or an image of one page.",
    "too-long": "This sample is too large for the AI model. Try a single-page sample, or an image of one page.",
    refusal: "The AI declined to analyse this sample. Try a different file.",
  },
  rewrite: {
    "cut-off": "The rewrite was cut off. Shorten the text or the instruction and try again.",
    "too-long": "This text is too long for the AI model. Shorten it and try again.",
    refusal: "The AI declined this rewrite. Check the text and the instruction for anything unusual and try again.",
  },
  tailoring: PROFILE_AND_JOB,
  "cover letter": PROFILE_AND_JOB,
  "keyword matching": PROFILE_AND_JOB,
};

describe("AI routes word model failures for their own input", () => {
  for (const reply of ["cut-off", "too-long", "refusal"] as const) {
    for (const [name, send] of Object.entries(routes)) {
      it(`${name}: ${reply}`, async () => {
        const calls = claude(reply);
        const code = { "cut-off": "truncated", "too-long": "too_large", refusal: "refused" }[reply];
        expect(await streamedError(await send())).toEqual({ code, message: expected[name][reply] });
        // The model was really asked: the wording comes from its answer, not from a check before it.
        expect(calls.length).toBeGreaterThan(0);
      });
    }
  }
});
