/**
 * The two engines that run on the computer the app runs on: the user's Claude
 * plan (through Claude Code) and a local model (through Ollama).
 *
 * Both act with what belongs to whoever runs the server: a signed-in Claude
 * account, the computer's processor. So they exist only when the server is
 * the user's own computer and the request comes from that computer. On a
 * hosted deployment they are off and never looked for.
 */
import { execFile } from "node:child_process";
import { homedir } from "node:os";
import { join } from "node:path";
import type { LocalEnginesStatus, LocalModelInfo } from "@/lib/api-types";
import { claudeCliEnv, lastPlanUsage } from "@/lib/ai/claude-cli";
import { OLLAMA_DEFAULT_URL } from "@/lib/ai/ollama";

/** Set by hosting platforms; the app's own marker is filled in at build time on Netlify (next.config.ts). */
const HOSTED_MARKERS = ["NETLIFY", "VERCEL", "AWS_LAMBDA_FUNCTION_NAME", "CF_PAGES", "RENDER", "FLY_APP_NAME", "K_SERVICE", "DYNO", "RAILWAY_ENVIRONMENT"];

function hostName(value: string | null | undefined): string | null {
  const first = value?.split(",")[0]?.trim().toLowerCase();
  if (!first) return null;
  // "localhost:3000", "127.0.0.1:3000", "[::1]:3000"
  if (first.startsWith("[")) return first.slice(0, first.indexOf("]") + 1) || null;
  return first.replace(/:\d+$/, "");
}

function isLoopbackHost(host: string | null): boolean {
  if (!host) return false;
  return host === "localhost" || host.endsWith(".localhost") || host === "[::1]" || /^127(\.\d{1,3}){3}$/.test(host);
}

function isLoopbackAddress(value: string): boolean {
  const address = value.trim().toLowerCase().replace(/^\[|\]$/g, "").replace(/^::ffff:/, "");
  return address === "::1" || /^127(\.\d{1,3}){3}$/.test(address);
}

/**
 * Whether this request may use the engines of this computer.
 *
 * - Never on a hosting platform, and never when APPLICABLE_LOCAL_ENGINES is "0".
 * - The page must have been opened at a loopback address (localhost,
 *   127.0.0.1, [::1]). A browser cannot fake the Host header, so a web page
 *   that points its own domain at this computer is refused as well.
 * - The caller's address, which Next.js records from the connection, must be
 *   this computer.
 *
 * A program on the same network could still send these headers by hand if the
 * server listens beyond this computer, which is why `npm run dev` and
 * `npm start` listen on 127.0.0.1 only.
 */
export function localEnginesAllowed(req: Request, env: Record<string, string | undefined> = process.env): boolean {
  const flag = env.APPLICABLE_LOCAL_ENGINES?.trim().toLowerCase();
  if (flag === "0" || flag === "off" || flag === "false") return false;
  if (HOSTED_MARKERS.some((name) => env[name]?.trim())) return false;
  // Read by name so the build-time value (next.config.ts) is seen too.
  const hostLimit = env === process.env ? process.env.APP_MAX_DURATION_SECONDS : env.APP_MAX_DURATION_SECONDS;
  if (hostLimit?.trim()) return false;

  const host = hostName(req.headers.get("host"));
  let urlHost: string | null = null;
  try {
    urlHost = hostName(new URL(req.url).host);
  } catch {
    return false;
  }
  if (!isLoopbackHost(host ?? urlHost) || !isLoopbackHost(urlHost)) return false;
  const forwardedHost = req.headers.get("x-forwarded-host");
  if (forwardedHost && !isLoopbackHost(hostName(forwardedHost))) return false;
  const forwardedFor = req.headers.get("x-forwarded-for");
  if (forwardedFor && !forwardedFor.split(",").every(isLoopbackAddress)) return false;
  return true;
}

/* ---------------- Claude Code ---------------- */

export interface ClaudePlanState {
  installed: boolean;
  signedIn: boolean;
  plan: string | null;
  /** The program that answered, to run for the calls themselves. */
  bin: string | null;
}

type Run = (bin: string, args: string[]) => Promise<{ stdout: string; missing: boolean }>;

const run: Run = (bin, args) =>
  new Promise((resolve) => {
    try {
      execFile(bin, args, { timeout: 8000, windowsHide: true, env: claudeCliEnv(process.env) as NodeJS.ProcessEnv, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        const code = (err as NodeJS.ErrnoException | null)?.code;
        // A program that is not there, or a shim that cannot be started without a shell.
        resolve({ stdout: String(stdout ?? ""), missing: code === "ENOENT" || code === "EINVAL" || code === "EACCES" });
      });
    } catch {
      resolve({ stdout: "", missing: true });
    }
  });

/** Where Claude Code may be: the configured path, the PATH, then its own installer's folder. */
export function claudeCandidates(env: Record<string, string | undefined> = process.env, platform: string = process.platform): string[] {
  const set = env.APPLICABLE_CLAUDE_BIN?.trim();
  if (set) return [set];
  return ["claude", join(homedir(), ".local", "bin", platform === "win32" ? "claude.exe" : "claude")];
}

/**
 * Asks Claude Code whether it is signed in (`claude auth status`, which
 * answers at once and sends nothing). Only the sign-in state and the plan's
 * name are kept: the account's e-mail address and organisation are not.
 */
export async function probeClaude(candidates: string[], runner: Run = run): Promise<ClaudePlanState> {
  for (const bin of candidates) {
    const { stdout, missing } = await runner(bin, ["auth", "status"]);
    if (missing) continue;
    let info: { loggedIn?: unknown; subscriptionType?: unknown } = {};
    try {
      info = JSON.parse(stdout) as typeof info;
    } catch {
      /* an older version prints text: installed, sign-in unknown */
    }
    const plan = typeof info.subscriptionType === "string" && /^[\w -]{1,30}$/.test(info.subscriptionType) ? info.subscriptionType : null;
    return { installed: true, signedIn: info.loggedIn === true, plan, bin };
  }
  return { installed: false, signedIn: false, plan: null, bin: null };
}

interface Cached<T> {
  at: number;
  value: Promise<T>;
}

/** Long enough that a page of requests asks once, short enough that signing in shows up at once. */
const FRESH_MS = 15_000;

let claudeCache: Cached<ClaudePlanState> | null = null;

export function claudePlanState(now: number = Date.now()): Promise<ClaudePlanState> {
  if (!claudeCache || now - claudeCache.at > FRESH_MS) claudeCache = { at: now, value: probeClaude(claudeCandidates()) };
  return claudeCache.value;
}

/* ---------------- Ollama ---------------- */

export interface OllamaModel extends LocalModelInfo {
  thinking: boolean;
  contextLength: number | null;
}

export interface OllamaState {
  running: boolean;
  models: OllamaModel[];
  baseUrl: string;
}

/** The address comes from the server's environment only, never from a request. */
export function ollamaUrl(env: Record<string, string | undefined> = process.env): string {
  const set = env.APPLICABLE_OLLAMA_URL?.trim();
  if (!set) return OLLAMA_DEFAULT_URL;
  try {
    const url = new URL(set);
    return url.protocol === "http:" || url.protocol === "https:" ? url.origin : OLLAMA_DEFAULT_URL;
  } catch {
    return OLLAMA_DEFAULT_URL;
  }
}

interface TagsReply {
  models?: Array<{ name?: string; size?: number; digest?: string; details?: { parameter_size?: string; family?: string } }>;
}
interface ShowReply {
  capabilities?: string[];
  model_info?: Record<string, unknown>;
}

const shown = new Map<string, Promise<ShowReply | null>>();

async function show(baseUrl: string, name: string, digest: string, doFetch: typeof fetch): Promise<ShowReply | null> {
  const key = `${baseUrl}|${name}|${digest}`;
  let entry = shown.get(key);
  if (!entry) {
    entry = doFetch(`${baseUrl}/api/show`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ model: name }), signal: AbortSignal.timeout(4000) })
      .then((res) => (res.ok ? (res.json() as Promise<ShowReply>) : null))
      .catch(() => null);
    shown.set(key, entry);
    // A failed lookup is asked again next time.
    void entry.then((value) => {
      if (!value) shown.delete(key);
    });
  }
  return entry;
}

/** The models Ollama has that can write text, with what each can do. */
export async function probeOllama(baseUrl: string, doFetch: typeof fetch = fetch): Promise<OllamaState> {
  let tags: TagsReply;
  try {
    const res = await doFetch(`${baseUrl}/api/tags`, { signal: AbortSignal.timeout(1500) });
    if (!res.ok) return { running: false, models: [], baseUrl };
    tags = (await res.json()) as TagsReply;
  } catch {
    return { running: false, models: [], baseUrl };
  }
  const models: OllamaModel[] = [];
  for (const m of tags.models ?? []) {
    if (!m.name || !/^[\w.\-/:]{1,200}$/.test(m.name)) continue;
    const info = await show(baseUrl, m.name, m.digest ?? "", doFetch);
    const capabilities = info?.capabilities ?? ["completion"];
    if (!capabilities.includes("completion")) continue; // embedding models cannot write
    const contextKey = Object.keys(info?.model_info ?? {}).find((k) => k.endsWith(".context_length"));
    const context = contextKey ? Number(info?.model_info?.[contextKey]) : NaN;
    models.push({
      name: m.name,
      sizeBytes: typeof m.size === "number" ? m.size : 0,
      parameters: m.details?.parameter_size ?? "",
      vision: capabilities.includes("vision"),
      thinking: capabilities.includes("thinking"),
      contextLength: Number.isFinite(context) && context > 0 ? context : null,
    });
  }
  return { running: true, models, baseUrl };
}

let ollamaCache: Cached<OllamaState> | null = null;

export function ollamaState(now: number = Date.now()): Promise<OllamaState> {
  if (!ollamaCache || now - ollamaCache.at > FRESH_MS) ollamaCache = { at: now, value: probeOllama(ollamaUrl()) };
  return ollamaCache.value;
}

/** For tests. */
export function forgetLocalEngines(): void {
  claudeCache = null;
  ollamaCache = null;
  shown.clear();
}

/**
 * Model families in the order they are preferred when several are installed:
 * newer and stronger at structured writing first. Only some have been run
 * through this app (docs/local-models.md says which). An installed model
 * outside the list is still usable: the largest one is picked.
 */
export const PREFERRED_LOCAL_MODELS = ["qwen3.5", "gemma4", "qwen3", "gemma3", "gpt-oss", "phi4", "mistral-small", "qwen2.5", "llama3"];

/** The model to use when Settings names none: APPLICABLE_LOCAL_MODEL if installed, else the best installed one. */
export function defaultLocalModel(models: OllamaModel[], env: Record<string, string | undefined> = process.env): OllamaModel | null {
  const set = env.APPLICABLE_LOCAL_MODEL?.trim();
  const named = set ? models.find((m) => m.name === set) : undefined;
  if (named) return named;
  const rank = (m: OllamaModel) => {
    const i = PREFERRED_LOCAL_MODELS.findIndex((family) => m.name.toLowerCase().startsWith(family));
    return i < 0 ? PREFERRED_LOCAL_MODELS.length : i;
  };
  return [...models].sort((a, b) => rank(a) - rank(b) || b.sizeBytes - a.sizeBytes)[0] ?? null;
}

/** What the Settings page shows about this computer's engines. */
export function localEnginesStatus(claude: ClaudePlanState, ollama: OllamaState): LocalEnginesStatus {
  return {
    claudePlan: { installed: claude.installed, signedIn: claude.signedIn, plan: claude.plan, usage: claude.signedIn ? lastPlanUsage() : null },
    ollama: {
      running: ollama.running,
      models: ollama.models.map(({ name, sizeBytes, parameters, vision }) => ({ name, sizeBytes, parameters, vision })),
      defaultModel: defaultLocalModel(ollama.models)?.name ?? null,
    },
  };
}
