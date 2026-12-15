import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { POST as signInRoute } from "@/app/api/engines/sign-in/route";
import * as engines from "./local-engines";
import * as signIn from "./sign-in";
import { openSignIn, signInArgs, signInEnv, terminalLaunch } from "./sign-in";

// The route is for this computer's engines, which are off in tests by default
// (src/test/setup.ts). Every program is stood in for: none is really run.
beforeEach(() => {
  vi.stubEnv("APPLICABLE_LOCAL_ENGINES", "1");
  vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: false, signedIn: false, plan: null, bin: null });
  vi.spyOn(engines, "chatgptPlanState").mockResolvedValue({ installed: false, signedIn: false, models: [], bin: null });
  vi.spyOn(engines, "geminiPlanState").mockResolvedValue({ installed: false, signedIn: false, bin: null, command: null });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  engines.forgetLocalEngines();
});

describe("opening a program's own sign-in", () => {
  it("runs only the program's sign-in, for the plan and not an API account", () => {
    expect(signInArgs("claude-plan")).toEqual(["auth", "login", "--claudeai"]);
    expect(signInArgs("chatgpt-plan")).toEqual(["login"]);
    expect(signInEnv("claude-plan", { PATH: "p", ANTHROPIC_API_KEY: "k" })).toEqual({ PATH: "p" });
    expect(signInEnv("chatgpt-plan", { PATH: "p", OPENAI_API_KEY: "k" })).toEqual({ PATH: "p" });
    // Gemini has no sign-in command: it is started as it is, and offers the sign-in itself.
    expect(signInArgs("gemini-plan")).toEqual([]);
    expect(signInEnv("gemini-plan", { PATH: "p", GEMINI_API_KEY: "k" })).toEqual({ PATH: "p", GEMINI_CLI_NO_RELAUNCH: "true" });
    expect(terminalLaunch("C:\\Users\\u\\AppData\\Roaming\\npm\\gemini.cmd", signInArgs("gemini-plan"), "win32", {})?.args).toEqual([
      '/d /c start "Sign in" cmd.exe /k ""C:\\Users\\u\\AppData\\Roaming\\npm\\gemini.cmd" "',
    ]);
  });

  it("opens a terminal that stays open on Windows and macOS, and none elsewhere", () => {
    const bin = "C:\\Users\\u\\AppData\\Roaming\\npm\\node_modules\\@openai\\codex\\codex.exe";
    expect(terminalLaunch(bin, ["login"], "win32", { ComSpec: "C:\\Windows\\system32\\cmd.exe" })).toEqual({
      file: "C:\\Windows\\system32\\cmd.exe",
      args: [`/d /c start "Sign in" cmd.exe /k ""${bin}" login"`],
      verbatim: true,
    });
    const mac = terminalLaunch("/opt/homebrew/bin/codex", ["login"], "darwin");
    expect(mac).toMatchObject({ file: "osascript", verbatim: false });
    expect(mac?.args[1]).toBe(`tell application "Terminal" to do script "'/opt/homebrew/bin/codex' 'login'"`);
    expect(terminalLaunch("/usr/bin/codex", ["login"], "linux")).toBeNull();
  });

  it("refuses a program path or argument that could break out of the command line", () => {
    for (const bin of ['C:\\x" & calc & "', "C:\\%PATH%\\codex.exe", "/tmp/a;rm -rf ~/codex", "/tmp/it's/codex", "C:\\a|b\\codex.exe"]) {
      expect(terminalLaunch(bin, ["login"], "win32"), bin).toBeNull();
      expect(terminalLaunch(bin, ["login"], "darwin"), bin).toBeNull();
    }
    expect(terminalLaunch("codex", ["login", "&calc"], "win32")).toBeNull();
  });

  it("reports when no window could be opened", async () => {
    const launch = vi.fn(async () => true);
    expect(await openSignIn("chatgpt-plan", "codex", { platform: "linux", launch })).toBe(false);
    expect(launch).not.toHaveBeenCalled();
    expect(await openSignIn("claude-plan", "claude", { platform: "win32", env: { ANTHROPIC_API_KEY: "k" }, launch })).toBe(true);
    expect(launch).toHaveBeenCalledWith(expect.objectContaining({ verbatim: true }), {});
  });
});

describe("the sign-in route", () => {
  const post = (body: unknown, headers: Record<string, string> = {}, url = "http://localhost:3000/api/engines/sign-in") =>
    signInRoute(
      new Request(url, {
        method: "POST",
        body: JSON.stringify(body),
        headers: { host: new URL(url).host, "content-type": "application/json", "sec-fetch-site": "same-origin", origin: new URL(url).origin, ...headers },
      }),
    );
  const codexOut = () => vi.spyOn(engines, "chatgptPlanState").mockResolvedValue({ installed: true, signedIn: false, models: [], bin: "C:/codex/codex.exe" });
  const claudeOut = () => vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: true, signedIn: false, plan: null, bin: "claude" });

  it("opens the sign-in of the program the status check found, then asks again", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T10:00:00Z"));
    codexOut();
    const open = vi.spyOn(signIn, "openSignIn").mockResolvedValue(true);
    const forget = vi.spyOn(engines, "forgetSignIns");
    const res = await post({ engine: "chatgpt-plan" });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ opened: true, command: "codex login" });
    expect(open).toHaveBeenCalledWith("chatgpt-plan", "C:/codex/codex.exe");
    expect(forget).toHaveBeenCalled();
    // A second click a moment later: the window that is open is the one to use.
    expect(await (await post({ engine: "chatgpt-plan" })).json()).toMatchObject({ code: "rate_limited" });
    // The other program has a window of its own, so its button still works.
    claudeOut();
    open.mockResolvedValue(false);
    expect(await (await post({ engine: "claude-plan" })).json()).toEqual({ opened: false, command: "claude auth login" });
    expect(open).toHaveBeenLastCalledWith("claude-plan", "claude");
    // No window opened, so trying again at once is not refused.
    expect(await (await post({ engine: "claude-plan" })).json()).toEqual({ opened: false, command: "claude auth login" });
    vi.setSystemTime(new Date("2026-12-15T10:01:00Z"));
    open.mockResolvedValue(true);
    expect(await (await post({ engine: "chatgpt-plan" })).json()).toEqual({ opened: true, command: "codex login" });
    vi.useRealTimers();
  });

  it("opens Gemini itself, through the command that starts it", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-12-15T12:00:00Z"));
    const open = vi.spyOn(signIn, "openSignIn").mockResolvedValue(true);
    vi.spyOn(engines, "geminiPlanState").mockResolvedValue({ installed: true, signedIn: false, bin: "C:/npm/node_modules/@google/gemini-cli/bundle/gemini.js", command: "C:/npm/gemini.cmd" });
    expect(await (await post({ engine: "gemini-plan" })).json()).toEqual({ opened: true, command: "gemini" });
    expect(open).toHaveBeenCalledWith("gemini-plan", "C:/npm/gemini.cmd");
    vi.spyOn(engines, "geminiPlanState").mockResolvedValue({ installed: false, signedIn: false, bin: null, command: null });
    expect(await (await post({ engine: "gemini-plan" })).json()).toMatchObject({ code: "engine_unavailable", message: "Gemini is not installed on this computer." });
    vi.useRealTimers();
  });

  it("does nothing for a program that is signed in already or missing", async () => {
    const open = vi.spyOn(signIn, "openSignIn").mockResolvedValue(true);
    vi.spyOn(engines, "claudePlanState").mockResolvedValue({ installed: true, signedIn: true, plan: "max", bin: "claude" });
    expect(await (await post({ engine: "claude-plan" })).json()).toEqual({ opened: false, command: "" });
    vi.spyOn(engines, "chatgptPlanState").mockResolvedValue({ installed: false, signedIn: false, models: [], bin: null });
    const res = await post({ engine: "chatgpt-plan" });
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "engine_unavailable", message: "Codex is not installed on this computer." });
    expect(open).not.toHaveBeenCalled();
  });

  it("is only for the app's own page on this computer, and only for the known programs", async () => {
    const open = vi.spyOn(signIn, "openSignIn").mockResolvedValue(true);
    const state = codexOut();
    // Another website, a page without the browser's marks, a hosted copy of the app.
    expect((await post({ engine: "chatgpt-plan" }, { "sec-fetch-site": "cross-site" })).status).toBe(403);
    expect((await post({ engine: "chatgpt-plan" }, { "sec-fetch-site": "", origin: "" })).status).toBe(503);
    expect((await post({ engine: "chatgpt-plan" }, {}, "https://applicable.example/api/engines/sign-in")).status).toBe(503);
    vi.stubEnv("NETLIFY", "true");
    expect((await post({ engine: "chatgpt-plan" })).status).toBe(503);
    vi.stubEnv("NETLIFY", "");
    // Anything but one of the known names, or a body that is not JSON.
    expect((await post({ engine: "local" })).status).toBe(400);
    expect((await post({ engine: "chatgpt-plan", bin: "calc.exe" })).status).toBe(400);
    expect((await post({ engine: "chatgpt-plan" }, { "content-type": "text/plain" })).status).toBe(400);
    expect(open).not.toHaveBeenCalled();
    expect(state).not.toHaveBeenCalled();
  });
});
