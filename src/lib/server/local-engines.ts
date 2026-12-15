/**
 * The engines that run on the computer the app runs on: the user's Claude plan
 * (through Claude Code), the user's ChatGPT plan (through Codex), the user's
 * Google account (through Gemini) and a local model (through Ollama).
 *
 * They act with what belongs to whoever runs the server: a signed-in account,
 * the computer's processor. So they exist only when the server is
 * the user's own computer and the request comes from that computer. On a
 * hosted deployment they are off and never looked for.
 */
import { execFile } from "node:child_process";
import { access, readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { GptModelInfo, LocalEnginesStatus, LocalModelInfo } from "@/lib/api-types";
import { claudeCliEnv, lastPlanUsage, type Env } from "@/lib/ai/claude-cli";
import { codexCliEnv } from "@/lib/ai/codex-cli";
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

type Run = (bin: string, args: string[]) => Promise<{ stdout: string; stderr?: string; missing: boolean }>;

const runWith = (env: Env): Run => (bin, args) =>
  new Promise((resolve) => {
    try {
      execFile(bin, args, { timeout: 8000, windowsHide: true, env: env as NodeJS.ProcessEnv, maxBuffer: 4 * 1024 * 1024 }, (err, stdout, stderr) => {
        const code = (err as NodeJS.ErrnoException | null)?.code;
        // A program that is not there, or a shim that cannot be started without a shell.
        resolve({ stdout: String(stdout ?? ""), stderr: String(stderr ?? ""), missing: code === "ENOENT" || code === "EINVAL" || code === "EACCES" });
      });
    } catch {
      resolve({ stdout: "", stderr: "", missing: true });
    }
  });

const run: Run = (bin, args) => runWith(claudeCliEnv(process.env))(bin, args);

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

/* ---------------- Codex (ChatGPT plan) ---------------- */

export interface ChatGptPlanState {
  installed: boolean;
  signedIn: boolean;
  models: GptModelInfo[];
  /** The program that answered, to run for the calls themselves. */
  bin: string | null;
}

/** Codex's own program for each platform, as its npm launcher (bin/codex.js) finds it. */
const CODEX_TARGETS: Record<string, string> = {
  "win32-x64": "x86_64-pc-windows-msvc",
  "win32-arm64": "aarch64-pc-windows-msvc",
  "darwin-x64": "x86_64-apple-darwin",
  "darwin-arm64": "aarch64-apple-darwin",
  "linux-x64": "x86_64-unknown-linux-musl",
  "linux-arm64": "aarch64-unknown-linux-musl",
};

/** The folders npm installs global packages into: the configured prefix, then the usual places. */
export function npmRoots(env: Record<string, string | undefined> = process.env, platform: string = process.platform, execPath: string = process.execPath): string[] {
  const win = platform === "win32";
  const prefix = env.npm_config_prefix?.trim();
  return [
    ...(prefix ? [win ? join(prefix, "node_modules") : join(prefix, "lib", "node_modules")] : []),
    ...(win
      ? [...(env.APPDATA ? [join(env.APPDATA, "npm", "node_modules")] : []), join(dirname(execPath), "node_modules")]
      : [join(dirname(dirname(execPath)), "lib", "node_modules"), "/usr/local/lib/node_modules", "/opt/homebrew/lib/node_modules"]),
  ];
}

/**
 * Where Codex may be: the configured path, then the program inside an npm
 * install. On Windows the npm command is a .cmd file, which cannot be started
 * without a shell, so the program it starts is run directly. Elsewhere the
 * command on the PATH runs as it is (the npm launcher or a Homebrew install).
 */
export function codexCandidates(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  arch: string = process.arch,
  execPath: string = process.execPath,
): string[] {
  const set = env.APPLICABLE_CODEX_BIN?.trim();
  if (set) return [set];
  const win = platform === "win32";
  const roots = npmRoots(env, platform, execPath);
  const target = CODEX_TARGETS[`${platform}-${arch}`];
  const exe = win ? "codex.exe" : "codex";
  const found: string[] = win ? [] : ["codex"];
  if (target) {
    const pkg = `codex-${platform}-${arch}`;
    for (const root of roots) {
      found.push(
        join(root, "@openai", "codex", "node_modules", "@openai", pkg, "vendor", target, "bin", exe),
        join(root, "@openai", pkg, "vendor", target, "bin", exe),
        join(root, "@openai", "codex", "vendor", target, "bin", exe),
      );
    }
  }
  // A codex.exe on the PATH (a standalone install).
  if (win) found.push("codex");
  return [...new Set(found)];
}

/** "Logged in using ChatGPT"; a login with an API key would bill the key, not the plan. */
export const chatgptSignedIn = (text: string) => /logged in using chatgpt/i.test(text);

/** The models in Codex's own list that it offers to choose, most recommended first. */
export function readCodexModels(json: string): GptModelInfo[] {
  let data: { models?: Array<{ slug?: unknown; display_name?: unknown; visibility?: unknown; priority?: unknown }> };
  try {
    data = JSON.parse(json) as typeof data;
  } catch {
    return [];
  }
  return (data.models ?? [])
    .filter((m) => m.visibility === "list" && typeof m.slug === "string" && /^[\w.:-]{1,80}$/.test(m.slug))
    .sort((a, b) => (typeof a.priority === "number" ? a.priority : 999) - (typeof b.priority === "number" ? b.priority : 999))
    .map((m) => ({ id: m.slug as string, name: typeof m.display_name === "string" && m.display_name.trim() ? m.display_name.trim().slice(0, 60) : (m.slug as string) }));
}

const runCodex: Run = (bin, args) => runWith(codexCliEnv(process.env))(bin, args);

/**
 * Asks Codex whether it is signed in with ChatGPT (`codex login status`, which
 * answers at once) and, when it is, which models the plan offers. Only the
 * sign-in state is kept, not the account.
 */
export async function probeCodex(candidates: string[], runner: Run = runCodex): Promise<ChatGptPlanState> {
  for (const bin of candidates) {
    const { stdout, stderr = "", missing } = await runner(bin, ["login", "status"]);
    if (missing) continue;
    const signedIn = chatgptSignedIn(`${stdout}\n${stderr}`);
    const models = signedIn ? readCodexModels((await runner(bin, ["debug", "models"])).stdout) : [];
    return { installed: true, signedIn, models, bin };
  }
  return { installed: false, signedIn: false, models: [], bin: null };
}

let codexCache: Cached<ChatGptPlanState> | null = null;

export function chatgptPlanState(now: number = Date.now()): Promise<ChatGptPlanState> {
  if (!codexCache || now - codexCache.at > FRESH_MS) codexCache = { at: now, value: probeCodex(codexCandidates()) };
  return codexCache.value;
}

/* ---------------- Gemini (Google account) ---------------- */

export interface GeminiPlanState {
  installed: boolean;
  signedIn: boolean;
  /** The program's script, to run for the calls themselves. */
  bin: string | null;
  /** The command that opens the program in a terminal, for its sign-in. */
  command: string | null;
}

export interface GeminiCandidate {
  bin: string;
  command: string;
}

/**
 * Where Gemini may be: the configured path, then its script inside an npm
 * install. The script is run with Node directly, because on Windows the npm
 * command is a .cmd file, which cannot be started without a shell.
 */
export function geminiCandidates(
  env: Record<string, string | undefined> = process.env,
  platform: string = process.platform,
  execPath: string = process.execPath,
): GeminiCandidate[] {
  const set = env.APPLICABLE_GEMINI_BIN?.trim();
  // A script cannot be started in a terminal by its path, so the sign-in uses the command on the PATH.
  if (set) return [{ bin: set, command: /\.[cm]?js$/i.test(set) ? "gemini" : set }];
  const win = platform === "win32";
  return npmRoots(env, platform, execPath).map((root) => ({
    bin: join(root, "@google", "gemini-cli", "bundle", "gemini.js"),
    // npm puts the command next to node_modules on Windows; elsewhere it is on the PATH.
    command: win ? join(dirname(root), "gemini.cmd") : "gemini",
  }));
}

/** The folder Gemini keeps its settings in. */
export function geminiHome(env: Record<string, string | undefined> = process.env): string {
  return join(env.GEMINI_CLI_HOME?.trim() || homedir(), ".gemini");
}

/**
 * Whether Gemini is set to sign in with Google and an account is signed in.
 * `settings` is its settings file and `accounts` its note of the signed-in
 * account; `hasLogin` says whether a stored login exists. Only yes or no is
 * kept: not the account's address, and the stored login is never opened.
 */
export function geminiSignedIn(settings: string | null, accounts: string | null, hasLogin: boolean): boolean {
  // Read by pattern: the settings file may hold comments, which plain JSON does not allow.
  if (!settings || !/"selectedType"\s*:\s*"oauth-personal"/.test(settings)) return false;
  return hasLogin || /"active"\s*:\s*"[^"]+"/.test(accounts ?? "");
}

export interface GeminiFiles {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string | null>;
}

const geminiFiles: GeminiFiles = {
  exists: (path) => access(path).then(() => true, () => false),
  read: (path) => readFile(path, "utf8").catch(() => null),
};

/** Looks for Gemini's script, and reads from its settings folder whether it is signed in with Google. Nothing is run. */
export async function probeGemini(candidates: GeminiCandidate[], home: string = geminiHome(), files: GeminiFiles = geminiFiles): Promise<GeminiPlanState> {
  for (const { bin, command } of candidates) {
    if (!(await files.exists(bin))) continue;
    const [settings, accounts, hasLogin] = await Promise.all([
      files.read(join(home, "settings.json")),
      files.read(join(home, "google_accounts.json")),
      files.exists(join(home, "oauth_creds.json")),
    ]);
    return { installed: true, signedIn: geminiSignedIn(settings, accounts, hasLogin), bin, command };
  }
  return { installed: false, signedIn: false, bin: null, command: null };
}

let geminiCache: Cached<GeminiPlanState> | null = null;

export function geminiPlanState(now: number = Date.now()): Promise<GeminiPlanState> {
  if (!geminiCache || now - geminiCache.at > FRESH_MS) geminiCache = { at: now, value: probeGemini(geminiCandidates()) };
  return geminiCache.value;
}

/** After a sign-in window was opened: the next status asks the programs again. */
export function forgetSignIns(): void {
  claudeCache = null;
  codexCache = null;
  geminiCache = null;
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
  codexCache = null;
  geminiCache = null;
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
export function localEnginesStatus(claude: ClaudePlanState, ollama: OllamaState, chatgpt: ChatGptPlanState, gemini: Pick<GeminiPlanState, "installed" | "signedIn">): LocalEnginesStatus {
  return {
    claudePlan: { installed: claude.installed, signedIn: claude.signedIn, plan: claude.plan, usage: claude.signedIn ? lastPlanUsage() : null },
    chatgptPlan: { installed: chatgpt.installed, signedIn: chatgpt.signedIn, models: chatgpt.models },
    geminiPlan: { installed: gemini.installed, signedIn: gemini.signedIn },
    ollama: {
      running: ollama.running,
      models: ollama.models.map(({ name, sizeBytes, parameters, vision }) => ({ name, sizeBytes, parameters, vision })),
      defaultModel: defaultLocalModel(ollama.models)?.name ?? null,
    },
  };
}
