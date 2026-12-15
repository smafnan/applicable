import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as analyzeJob } from "@/app/api/job/analyze/route";
import type { StatusResponse } from "@/lib/api-types";
import { resolveLlm, statusFor } from "./ai";
import * as engines from "./local-engines";
import {
  chatgptSignedIn,
  claudeCandidates,
  codexCandidates,
  defaultLocalModel,
  geminiCandidates,
  geminiHome,
  geminiSignedIn,
  localEnginesAllowed,
  ollamaUrl,
  probeClaude,
  probeCodex,
  probeGemini,
  probeOllama,
  readCodexModels,
  type ChatGptPlanState,
  type GeminiPlanState,
  type OllamaModel,
} from "./local-engines";

const request = (url: string, headers: Record<string, string> = {}) => new Request(url, { headers });
const local = (headers: Record<string, string> = {}) => request("http://localhost:3000/api/status", { host: "localhost:3000", ...headers });

const model = (name: string, sizeBytes: number, extra: Partial<OllamaModel> = {}): OllamaModel => ({ name, sizeBytes, parameters: "", vision: false, thinking: false, contextLength: 32768, ...extra });

const NO_CODEX: ChatGptPlanState = { installed: false, signedIn: false, models: [], bin: null };
const GPT = { id: "gpt-6.2-sol", name: "GPT-6.2-Sol" };
const codex = (state: Partial<ChatGptPlanState>) => vi.spyOn(engines, "chatgptPlanState").mockResolvedValue({ ...NO_CODEX, ...state });

const NO_GEMINI: GeminiPlanState = { installed: false, signedIn: false, bin: null, command: null };
const gemini = (state: Partial<GeminiPlanState>) => vi.spyOn(engines, "geminiPlanState").mockResolvedValue({ ...NO_GEMINI, ...state });

// These tests are about this computer's engines, so they switch them back on
// (src/test/setup.ts) and stand in for every program: none that is really
// installed is ever run.
beforeEach(() => {
  vi.stubEnv("APPLICABLE_LOCAL_ENGINES", "1");
  vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: false, signedIn: false, plan: null, bin: null });
  codex({});
  gemini({});
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  engines.forgetLocalEngines();
});

describe("this computer's engines are only for this computer", () => {
  it("allows a page opened at a loopback address", () => {
    expect(localEnginesAllowed(local(), {})).toBe(true);
    expect(localEnginesAllowed(request("http://127.0.0.1:3000/api/status", { host: "127.0.0.1:3000", "x-forwarded-for": "::ffff:127.0.0.1", "x-forwarded-host": "127.0.0.1:3000" }), {})).toBe(true);
    expect(localEnginesAllowed(request("http://[::1]:3000/api/status", { host: "[::1]:3000", "x-forwarded-for": "::1" }), {})).toBe(true);
    expect(localEnginesAllowed(request("http://app.localhost:3000/api/status", { host: "app.localhost:3000" }), {})).toBe(true);
  });

  it("refuses any other address, a proxy in front, and a caller from the network", () => {
    expect(localEnginesAllowed(request("http://192.168.1.20:3000/api/status", { host: "192.168.1.20:3000" }), {})).toBe(false);
    expect(localEnginesAllowed(request("https://applicable.example/api/status", { host: "applicable.example" }), {})).toBe(false);
    // A web page that points its own domain at this computer: the browser sends that domain as Host.
    expect(localEnginesAllowed(request("http://localhost:3000/api/status", { host: "evil.example:3000" }), {})).toBe(false);
    expect(localEnginesAllowed(request("http://localhost.evil.example:3000/api/status", { host: "localhost.evil.example:3000" }), {})).toBe(false);
    expect(localEnginesAllowed(local({ "x-forwarded-host": "applicable.example" }), {})).toBe(false);
    expect(localEnginesAllowed(local({ "x-forwarded-for": "192.168.1.77" }), {})).toBe(false);
    expect(localEnginesAllowed(local({ "x-forwarded-for": "127.0.0.1, 203.0.113.9" }), {})).toBe(false);
  });

  it("is off on a hosting platform and when switched off", () => {
    expect(localEnginesAllowed(local(), { NETLIFY: "true" })).toBe(false);
    expect(localEnginesAllowed(local(), { VERCEL: "1" })).toBe(false);
    expect(localEnginesAllowed(local(), { AWS_LAMBDA_FUNCTION_NAME: "fn" })).toBe(false);
    expect(localEnginesAllowed(local(), { APP_MAX_DURATION_SECONDS: "60" })).toBe(false);
    expect(localEnginesAllowed(local(), { APPLICABLE_LOCAL_ENGINES: "0" })).toBe(false);
    expect(localEnginesAllowed(local(), { APPLICABLE_LOCAL_ENGINES: "1" })).toBe(true);
  });
});

describe("finding Claude Code", () => {
  it("keeps the sign-in state and the plan, and nothing else about the account", async () => {
    const answer = JSON.stringify({ loggedIn: true, authMethod: "claude.ai", email: "someone@example.com", orgName: "Private Org", subscriptionType: "max" });
    const state = await probeClaude(["claude"], async () => ({ stdout: answer, missing: false }));
    expect(state).toEqual({ installed: true, signedIn: true, plan: "max", bin: "claude" });
    expect(JSON.stringify(state)).not.toMatch(/example\.com|Private Org/);
  });

  it("tries the next place when the first is not there, and reports signed out or missing", async () => {
    const tried: string[] = [];
    const state = await probeClaude(["claude", "/home/u/.local/bin/claude"], async (bin) => {
      tried.push(bin);
      return bin === "claude" ? { stdout: "", missing: true } : { stdout: '{"loggedIn":false}', missing: false };
    });
    expect(tried).toEqual(["claude", "/home/u/.local/bin/claude"]);
    expect(state).toEqual({ installed: true, signedIn: false, plan: null, bin: "/home/u/.local/bin/claude" });
    expect(await probeClaude(["claude"], async () => ({ stdout: "", missing: true }))).toEqual({ installed: false, signedIn: false, plan: null, bin: null });
    // Text instead of JSON: installed, but not known to be signed in.
    expect(await probeClaude(["claude"], async () => ({ stdout: "Logged in as …", missing: false }))).toMatchObject({ installed: true, signedIn: false });
  });

  it("looks where it is told to, else on the PATH and in the installer's folder", () => {
    expect(claudeCandidates({ APPLICABLE_CLAUDE_BIN: "D:/tools/claude.exe" })).toEqual(["D:/tools/claude.exe"]);
    const found = claudeCandidates({}, "win32");
    expect(found[0]).toBe("claude");
    expect(found[1]).toMatch(/\.local[\\/]bin[\\/]claude\.exe$/);
  });
});

describe("finding Codex", () => {
  const models = JSON.stringify({
    models: [
      { slug: "gpt-6.1-terra", display_name: "GPT-6.1-Terra", visibility: "list", priority: 4 },
      { slug: "gpt-6.2-sol", display_name: "GPT-6.2-Sol", visibility: "list", priority: 1 },
      { slug: "codex-auto-review", display_name: "Auto review", visibility: "hide", priority: 0 },
      { slug: "bad slug; rm", display_name: "Bad", visibility: "list", priority: 2 },
    ],
  });

  it("counts only a ChatGPT sign-in, and lists the plan's models most recommended first", async () => {
    const asked: string[][] = [];
    const state = await probeCodex(["codex.exe"], async (_bin, args) => {
      asked.push(args);
      // Codex writes the sign-in state on standard error.
      return args[0] === "login" ? { stdout: "", stderr: "Logged in using ChatGPT\n", missing: false } : { stdout: models, missing: false };
    });
    expect(state).toEqual({ installed: true, signedIn: true, models: [GPT, { id: "gpt-6.1-terra", name: "GPT-6.1-Terra" }], bin: "codex.exe" });
    expect(asked).toEqual([["login", "status"], ["debug", "models"]]);
    expect(chatgptSignedIn("Logged in using an API key - sk-proj-***")).toBe(false);
    expect(await probeCodex(["codex.exe"], async () => ({ stdout: "", stderr: "Logged in using an API key", missing: false }))).toEqual({ installed: true, signedIn: false, models: [], bin: "codex.exe" });
    expect(await probeCodex(["a", "b"], async () => ({ stdout: "", missing: true }))).toEqual(NO_CODEX);
    expect(readCodexModels("not json")).toEqual([]);
  });

  it("runs Codex's own program on Windows, where the npm command needs a shell", () => {
    expect(codexCandidates({ APPLICABLE_CODEX_BIN: "D:/tools/codex.exe" })).toEqual(["D:/tools/codex.exe"]);
    const win = codexCandidates({ APPDATA: "C:/Users/u/AppData/Roaming" }, "win32", "x64", "C:/Program Files/nodejs/node.exe");
    expect(win[0].replace(/\\/g, "/")).toBe(
      "C:/Users/u/AppData/Roaming/npm/node_modules/@openai/codex/node_modules/@openai/codex-win32-x64/vendor/x86_64-pc-windows-msvc/bin/codex.exe",
    );
    expect(win.at(-1)).toBe("codex");
    expect(win.slice(0, -1).every((p) => p.endsWith("codex.exe"))).toBe(true);
    const mac = codexCandidates({}, "darwin", "arm64", "/opt/homebrew/bin/node");
    expect(mac[0]).toBe("codex");
    expect(mac.some((p) => p.replace(/\\/g, "/").endsWith("@openai/codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex"))).toBe(true);
  });
});

describe("finding Gemini", () => {
  const SCRIPT = "C:/Users/u/AppData/Roaming/npm/node_modules/@google/gemini-cli/bundle/gemini.js";
  const files = (present: string[], texts: Record<string, string> = {}) => ({
    exists: async (path: string) => present.includes(path.replace(/\\/g, "/")),
    read: async (path: string) => texts[path.replace(/\\/g, "/")] ?? null,
  });
  const GOOGLE = '{ "security": { "auth": { "selectedType": "oauth-personal" } } }';

  it("looks for its script in npm's folders, and takes a configured path as it is", () => {
    expect(geminiCandidates({ APPLICABLE_GEMINI_BIN: "D:/tools/gemini.js" })).toEqual([{ bin: "D:/tools/gemini.js", command: "gemini" }]);
    expect(geminiCandidates({ APPLICABLE_GEMINI_BIN: "D:/tools/gemini.exe" })).toEqual([{ bin: "D:/tools/gemini.exe", command: "D:/tools/gemini.exe" }]);
    const win = geminiCandidates({ APPDATA: "C:/Users/u/AppData/Roaming" }, "win32", "C:/Program Files/nodejs/node.exe");
    expect(win[0].bin.replace(/\\/g, "/")).toBe(SCRIPT);
    expect(win[0].command.replace(/\\/g, "/")).toBe("C:/Users/u/AppData/Roaming/npm/gemini.cmd");
    const mac = geminiCandidates({}, "darwin", "/opt/homebrew/bin/node");
    expect(mac.every((c) => c.command === "gemini")).toBe(true);
    expect(mac.some((c) => c.bin.replace(/\\/g, "/") === "/opt/homebrew/lib/node_modules/@google/gemini-cli/bundle/gemini.js")).toBe(true);
    expect(geminiHome({ GEMINI_CLI_HOME: "D:/elsewhere" }).replace(/\\/g, "/")).toBe("D:/elsewhere/.gemini");
  });

  it("counts as signed in only when set to the Google sign-in with an account there", () => {
    expect(geminiSignedIn(GOOGLE, '{"active":"someone@example.com","old":[]}', false)).toBe(true);
    expect(geminiSignedIn(GOOGLE, null, true)).toBe(true);
    // Comments are allowed in its settings file.
    expect(geminiSignedIn('{\n  // my settings\n  "security": { "auth": { "selectedType": "oauth-personal" } }\n}', null, true)).toBe(true);
    // Signed out again: the choice is kept but the account is gone.
    expect(geminiSignedIn(GOOGLE, '{"active":null,"old":["someone@example.com"]}', false)).toBe(false);
    // An API key would bill the key, not the account.
    expect(geminiSignedIn('{ "security": { "auth": { "selectedType": "gemini-api-key" } } }', '{"active":"someone@example.com"}', true)).toBe(false);
    expect(geminiSignedIn(null, null, true)).toBe(false);
  });

  it("reports what it found, and never the account", async () => {
    const candidates = [{ bin: "C:/missing/gemini.js", command: "gemini" }, { bin: SCRIPT, command: "C:/Users/u/AppData/Roaming/npm/gemini.cmd" }];
    const home = "C:/Users/u/.gemini";
    const state = await probeGemini(candidates, home, files([SCRIPT], { [`${home}/settings.json`]: GOOGLE, [`${home}/google_accounts.json`]: '{"active":"someone@example.com"}' }));
    expect(state).toEqual({ installed: true, signedIn: true, bin: SCRIPT, command: "C:/Users/u/AppData/Roaming/npm/gemini.cmd" });
    expect(JSON.stringify(state)).not.toContain("someone");
    expect(await probeGemini(candidates, home, files([SCRIPT]))).toMatchObject({ installed: true, signedIn: false });
    expect(await probeGemini(candidates, home, files([]))).toEqual(NO_GEMINI);
  });
});

describe("finding local models", () => {
  const tags = { models: [{ name: "qwen2.5vl:7b", size: 6e9, digest: "a", details: { parameter_size: "8.3B" } }, { name: "nomic-embed-text:latest", size: 3e8, digest: "b" }, { name: "bad name; rm", size: 1 }] };
  const ollama = (async (url: string | URL | Request, init?: RequestInit) => {
    if (String(url).endsWith("/api/tags")) return Response.json(tags);
    const asked = (JSON.parse(String(init?.body)) as { model: string }).model;
    if (asked.startsWith("nomic")) return Response.json({ capabilities: ["embedding"] });
    return Response.json({ capabilities: ["completion", "vision"], model_info: { "qwen25vl.context_length": 128000 } });
  }) as typeof fetch;

  it("lists the models that can write, with what each can do", async () => {
    const state = await probeOllama("http://127.0.0.1:11434", ollama);
    expect(state.running).toBe(true);
    expect(state.models).toEqual([{ name: "qwen2.5vl:7b", sizeBytes: 6e9, parameters: "8.3B", vision: true, thinking: false, contextLength: 128000 }]);
  });

  it("reports Ollama as not running when it does not answer", async () => {
    const down = (async () => {
      throw new TypeError("fetch failed");
    }) as typeof fetch;
    expect(await probeOllama("http://127.0.0.1:11434", down)).toEqual({ running: false, models: [], baseUrl: "http://127.0.0.1:11434" });
  });

  it("picks the configured model, else the best-known family, else the largest", () => {
    const models = [model("llama3.2:3b", 2e9), model("qwen3:14b", 9e9), model("qwen3:8b", 5e9), model("mystery:70b", 40e9)];
    expect(defaultLocalModel(models, {})?.name).toBe("qwen3:14b");
    expect(defaultLocalModel(models, { APPLICABLE_LOCAL_MODEL: "llama3.2:3b" })?.name).toBe("llama3.2:3b");
    expect(defaultLocalModel(models, { APPLICABLE_LOCAL_MODEL: "not-installed" })?.name).toBe("qwen3:14b");
    expect(defaultLocalModel([model("mystery:7b", 4e9), model("mystery:70b", 40e9)], {})?.name).toBe("mystery:70b");
    expect(defaultLocalModel([], {})).toBeNull();
  });

  it("takes Ollama's address from the server's settings only", () => {
    expect(ollamaUrl({})).toBe("http://127.0.0.1:11434");
    expect(ollamaUrl({ APPLICABLE_OLLAMA_URL: "http://gpu-box:11434/" })).toBe("http://gpu-box:11434");
    expect(ollamaUrl({ APPLICABLE_OLLAMA_URL: "file:///etc/passwd" })).toBe("http://127.0.0.1:11434");
  });
});

describe("choosing the engine for a request", () => {
  const KEY = "sk-ant-fake-0000000000000000000000000000000000";
  const post = (headers: Record<string, string>, url = "http://localhost:3000/api/tailor") => new Request(url, { method: "POST", headers: { host: new URL(url).host, ...headers } });
  const signedIn = () => vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: true, signedIn: true, plan: "max", bin: "claude" });
  const signedOut = () => vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: true, signedIn: false, plan: null, bin: "claude" });
  const withModels = (...models: OllamaModel[]) => vi.spyOn(engines, "ollamaState").mockResolvedValue({ running: true, models, baseUrl: "http://127.0.0.1:11434" });
  const noOllama = () => vi.spyOn(engines, "ollamaState").mockResolvedValue({ running: false, models: [], baseUrl: "http://127.0.0.1:11434" });

  it("automatic: the Claude plan first, then the ChatGPT plan, then Gemini, then an API key, then a local model", async () => {
    signedIn();
    codex({ installed: true, signedIn: true, models: [GPT], bin: "codex.exe" });
    gemini({ installed: true, signedIn: true, bin: "gemini.js", command: "gemini" });
    withModels(model("qwen3:14b", 9e9));
    // A key no longer goes before a plan that is signed in, whether it is the user's or the server's.
    expect(await resolveLlm(post({ "x-anthropic-key": KEY }))).toMatchObject({ engine: "claude-plan", model: "claude-opus-5-5" });
    vi.stubEnv("ANTHROPIC_API_KEY", KEY);
    expect(await resolveLlm(post({}))).toMatchObject({ engine: "claude-plan" });
    vi.stubEnv("ANTHROPIC_API_KEY", "");
    signedOut();
    expect(await resolveLlm(post({ "x-anthropic-key": KEY }))).toMatchObject({ engine: "chatgpt-plan", model: "codex-default", reads: { pdf: false, image: true } });
    codex({ installed: true, signedIn: false, bin: "codex.exe" });
    expect(await resolveLlm(post({ "x-anthropic-key": KEY }))).toMatchObject({ engine: "gemini-plan", model: "gemini-default", reads: { pdf: false, image: false } });
    gemini({ installed: true, signedIn: false, bin: "gemini.js", command: "gemini" });
    expect(await resolveLlm(post({ "x-anthropic-key": KEY }))).toMatchObject({ engine: "api" });
    expect(await resolveLlm(post({}))).toMatchObject({ engine: "local", model: "qwen3:14b" });
    noOllama();
    expect(await resolveLlm(post({}))).toMatchObject({ code: "no_api_key", message: expect.stringContaining("No AI engine is ready") });
  });

  it("uses Gemini only when it is signed in with Google, with the server's model if one is named", async () => {
    gemini({ installed: true, signedIn: true, bin: "gemini.js", command: "gemini" });
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan", "x-anthropic-key": KEY }))).toMatchObject({ engine: "gemini-plan", model: "gemini-default" });
    vi.stubEnv("APPLICABLE_GEMINI_MODEL", "gemini-3.5-flash");
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan" }))).toMatchObject({ engine: "gemini-plan", model: "gemini-3.5-flash" });
    vi.stubEnv("APPLICABLE_GEMINI_MODEL", "--yolo; rm");
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan" }))).toMatchObject({ engine: "gemini-plan", model: "gemini-default" });
    gemini({ installed: true, signedIn: false, bin: "gemini.js", command: "gemini" });
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("Sign in with Google") });
    gemini({});
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("was not found") });
    expect(await resolveLlm(post({ "x-ai-engine": "gemini-plan" }, "https://applicable.example/api/tailor"))).toMatchObject({ message: expect.stringContaining("your own computer") });
  });

  it("a named engine is used even when a key is there, with the chosen model", async () => {
    signedIn();
    withModels(model("qwen3:14b", 9e9), model("gemma3:12b", 8e9, { vision: true }));
    expect(await resolveLlm(post({ "x-ai-engine": "claude-plan", "x-anthropic-key": KEY, "x-ai-model": "claude-sonnet-5-5" }))).toMatchObject({ engine: "claude-plan", model: "claude-sonnet-5-5" });
    expect(await resolveLlm(post({ "x-ai-engine": "local", "x-ai-local-model": "gemma3:12b" }))).toMatchObject({ engine: "local", model: "gemma3:12b", reads: { image: true, pdf: false } });
    expect(await resolveLlm(post({ "x-ai-engine": "api" }))).toMatchObject({ code: "no_api_key" });
  });

  it("only an installed local model is ever asked for", async () => {
    withModels(model("qwen3:14b", 9e9));
    expect(await resolveLlm(post({ "x-ai-engine": "local", "x-ai-local-model": "../../etc/passwd" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("is not installed") });
    withModels();
    expect(await resolveLlm(post({ "x-ai-engine": "local" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("no model installed") });
    noOllama();
    expect(await resolveLlm(post({ "x-ai-engine": "local" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("not running") });
  });

  it("uses the ChatGPT plan with a model from Codex's own list only", async () => {
    codex({ installed: true, signedIn: true, models: [GPT], bin: "codex.exe" });
    expect(await resolveLlm(post({ "x-ai-engine": "chatgpt-plan", "x-anthropic-key": KEY, "x-ai-gpt-model": "gpt-6.2-sol" }))).toMatchObject({ engine: "chatgpt-plan", model: "gpt-6.2-sol" });
    expect(await resolveLlm(post({ "x-ai-engine": "chatgpt-plan", "x-ai-gpt-model": "gpt-9-made-up" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("does not offer") });
    codex({ installed: true, signedIn: false, bin: "codex.exe" });
    expect(await resolveLlm(post({ "x-ai-engine": "chatgpt-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("Sign in with ChatGPT") });
    codex({});
    expect(await resolveLlm(post({ "x-ai-engine": "chatgpt-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("was not found") });
    expect(await resolveLlm(post({ "x-ai-engine": "chatgpt-plan" }, "https://applicable.example/api/tailor"))).toMatchObject({ message: expect.stringContaining("your own computer") });
  });

  it("says what to do when Claude Code is signed out or missing", async () => {
    signedOut();
    expect(await resolveLlm(post({ "x-ai-engine": "claude-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("signed out") });
    vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: false, signedIn: false, plan: null, bin: null });
    expect(await resolveLlm(post({ "x-ai-engine": "claude-plan" }))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("was not found") });
  });

  it("away from this computer, never looks for either engine", async () => {
    const claude = signedIn();
    const ollama = withModels(model("qwen3:14b", 9e9));
    const hosted = "https://applicable.example/api/tailor";
    expect(await resolveLlm(post({ "x-ai-engine": "claude-plan" }, hosted))).toMatchObject({ code: "engine_unavailable", message: expect.stringContaining("your own computer") });
    expect(await resolveLlm(post({ "x-ai-engine": "local" }, hosted))).toMatchObject({ code: "engine_unavailable" });
    expect(await resolveLlm(post({}, hosted))).toMatchObject({ code: "no_api_key", message: "No Claude API key is set. Add your key in Settings to start generating." });
    vi.stubEnv("NETLIFY", "true");
    expect(await resolveLlm(post({ "x-ai-engine": "claude-plan" }))).toMatchObject({ code: "engine_unavailable" });
    expect(claude).not.toHaveBeenCalled();
    expect(ollama).not.toHaveBeenCalled();
  });

  it("the routes answer with the engine's error before reading the body", async () => {
    noOllama();
    const res = await analyzeJob(new Request("http://localhost:3000/api/job/analyze", { method: "POST", body: "{}", headers: { host: "localhost:3000", "content-type": "application/json", "x-ai-engine": "local" } }));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "engine_unavailable" });
  });
});

describe("the status endpoint", () => {
  const get = (req: Request): Promise<StatusResponse> => statusFor(req);

  it("tells this computer's own page what is installed, without account details", async () => {
    vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: true, signedIn: true, plan: "max", bin: "C:/Users/someone/.local/bin/claude.exe" });
    vi.spyOn(engines, "ollamaState").mockResolvedValue({ running: true, models: [model("qwen3:14b", 9e9, { vision: false })], baseUrl: "http://127.0.0.1:11434" });
    codex({ installed: true, signedIn: true, models: [GPT], bin: "C:/Users/someone/AppData/Roaming/npm/codex.exe" });
    gemini({ installed: true, signedIn: true, bin: "C:/Users/someone/AppData/Roaming/npm/node_modules/@google/gemini-cli/bundle/gemini.js", command: "C:/Users/someone/AppData/Roaming/npm/gemini.cmd" });
    const body = await get(local());
    expect(body.local).toEqual({
      claudePlan: { installed: true, signedIn: true, plan: "max", usage: null },
      chatgptPlan: { installed: true, signedIn: true, models: [GPT] },
      geminiPlan: { installed: true, signedIn: true },
      ollama: { running: true, models: [{ name: "qwen3:14b", sizeBytes: 9e9, parameters: "", vision: false }], defaultModel: "qwen3:14b" },
    });
    expect(JSON.stringify(body)).not.toContain("someone");
  });

  it("says nothing about them to anyone else", async () => {
    const claude = vi.spyOn(engines, "claudePlanState");
    const gpt = codex({});
    expect((await get(request("https://applicable.example/api/status", { host: "applicable.example" }))).local).toBeUndefined();
    expect((await get(local({ "sec-fetch-site": "cross-site" }))).local).toBeUndefined();
    vi.stubEnv("APP_ACCESS_CODE", "open-sesame");
    expect((await get(local())).local).toBeUndefined();
    expect(claude).not.toHaveBeenCalled();
    expect(gpt).not.toHaveBeenCalled();
  });
});
