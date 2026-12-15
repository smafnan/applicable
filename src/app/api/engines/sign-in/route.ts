import { z } from "zod";
import { SIGN_IN_ENGINES, type ApiErrorBody, type SignInEngine, type SignInResponse } from "@/lib/api-types";
import { BAD_REQUEST } from "@/lib/server/ai";
import { checkAccess, jsonError } from "@/lib/server/access";
import { KB, readJsonBody, RequestError } from "@/lib/server/body";
import { chatgptPlanState, claudePlanState, forgetSignIns, geminiPlanState, localEnginesAllowed } from "@/lib/server/local-engines";
import { openSignIn, signInCommand } from "@/lib/server/sign-in";

/** The engine's name and nothing else: no part of the command comes from the request. */
const bodySchema = z.strictObject({ engine: z.enum(SIGN_IN_ENGINES) });

const NOT_HERE: ApiErrorBody = {
  code: "engine_unavailable",
  message: "Signing in can only be started from Applicable running on your own computer.",
};

/** A sign-in window opened a moment ago is still the one to use. Each program has its own window. */
const QUIET_MS = 15_000;
const lastOpened: Record<SignInEngine, number> = { "claude-plan": 0, "chatgpt-plan": 0, "gemini-plan": 0 };

const NOT_INSTALLED: Record<SignInEngine, string> = {
  "claude-plan": "Claude Code is not installed on this computer.",
  "chatgpt-plan": "Codex is not installed on this computer.",
  "gemini-plan": "Gemini is not installed on this computer.",
};

/** Whether the engine's program is there and signed in, and what to start for its sign-in. */
async function programState(engine: SignInEngine): Promise<{ installed: boolean; signedIn: boolean; bin: string | null }> {
  if (engine === "claude-plan") return claudePlanState();
  if (engine === "chatgpt-plan") return chatgptPlanState();
  const gemini = await geminiPlanState();
  return { installed: gemini.installed, signedIn: gemini.signedIn, bin: gemini.command };
}

/** The page itself must ask: a browser marks its own requests, and other sites cannot fake that. */
function fromOwnPage(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site")?.trim().toLowerCase();
  if (site) return site === "same-origin";
  return !!req.headers.get("origin")?.trim();
}

/** Opens Claude Code's, Codex's or Gemini's own sign-in in a terminal window on this computer. A POST handler always runs at request time. */
export async function POST(req: Request): Promise<Response> {
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  if (!localEnginesAllowed(req) || !fromOwnPage(req)) return jsonError(NOT_HERE);
  let body: unknown;
  try {
    body = await readJsonBody(req, KB);
  } catch (err) {
    return jsonError(err instanceof RequestError ? err.body : BAD_REQUEST);
  }
  const parsed = bodySchema.safeParse(body);
  if (!parsed.success) return jsonError(BAD_REQUEST);
  const engine = parsed.data.engine;

  const state = await programState(engine);
  const command = signInCommand(engine);
  if (!state.installed || !state.bin) {
    return jsonError({ code: "engine_unavailable", message: NOT_INSTALLED[engine] });
  }
  if (state.signedIn) return Response.json({ opened: false, command: "" } satisfies SignInResponse, { headers: { "Cache-Control": "no-store" } });
  if (Date.now() - lastOpened[engine] < QUIET_MS) {
    return jsonError({ code: "rate_limited", message: "A sign-in window opened a moment ago. Finish signing in there." });
  }
  // Marked before opening, so a double click cannot open two windows; cleared if none opened.
  lastOpened[engine] = Date.now();
  const opened = await openSignIn(engine, state.bin);
  if (!opened) lastOpened[engine] = 0;
  // The next status check asks the program again instead of using what it said before.
  forgetSignIns();
  return Response.json({ opened, command } satisfies SignInResponse, { headers: { "Cache-Control": "no-store" } });
}
