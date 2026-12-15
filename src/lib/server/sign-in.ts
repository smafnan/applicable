/**
 * Opens the sign-in of Claude Code, Codex or Gemini in a terminal window on
 * this computer, for Settings' "Sign in with Claude", "Sign in with ChatGPT"
 * and "Sign in with Google".
 *
 * The app only starts the program's own sign-in (`claude auth login`,
 * `codex login`, or `gemini`, which asks how to sign in when it starts): the
 * user signs in in their browser and in that window, and the app never sees a
 * password, code or token. Nothing in the request is passed to the command:
 * the engine is one of three names, and the program is the one the status
 * check found.
 */
import { spawn } from "node:child_process";
import type { SignInEngine } from "@/lib/api-types";
import { claudeCliEnv, type Env } from "@/lib/ai/claude-cli";
import { codexCliEnv } from "@/lib/ai/codex-cli";
import { geminiCliEnv } from "@/lib/ai/gemini-cli";

/** The program's own sign-in, as arguments. Claude's asks for the subscription login, not an API account. */
export function signInArgs(engine: SignInEngine): string[] {
  if (engine === "gemini-plan") return []; // Gemini has no sign-in command: it offers the sign-in when it starts.
  return engine === "claude-plan" ? ["auth", "login", "--claudeai"] : ["login"];
}

/** The command to type by hand when no window can be opened. */
export function signInCommand(engine: SignInEngine): string {
  if (engine === "gemini-plan") return "gemini";
  return engine === "claude-plan" ? "claude auth login" : "codex login";
}

/** The environment of the sign-in: without API keys, so the program signs in to the plan. */
export function signInEnv(engine: SignInEngine, env: Env): Env {
  if (engine === "gemini-plan") return geminiCliEnv(env);
  return engine === "claude-plan" ? claudeCliEnv(env) : codexCliEnv(env);
}

/** A path that is safe to put in a command line: no quotes, variables or command separators. */
const SAFE_PATH = /^[^"%&|<>^!`$;'\r\n]+$/;

export interface TerminalLaunch {
  file: string;
  args: string[];
  /** Windows: the arguments are one prepared command line. */
  verbatim: boolean;
}

/** How to open a visible terminal running the program; null where there is no known way. */
export function terminalLaunch(bin: string, args: string[], platform: string = process.platform, env: Env = process.env): TerminalLaunch | null {
  if (!SAFE_PATH.test(bin) || !args.every((a) => /^[\w-]+$/.test(a))) return null;
  if (platform === "win32") {
    // start "title" cmd /k ""<program>" args": cmd keeps the window open so the result can be read.
    return { file: env.ComSpec?.trim() || "cmd.exe", args: [`/d /c start "Sign in" cmd.exe /k ""${bin}" ${args.join(" ")}"`], verbatim: true };
  }
  if (platform === "darwin") {
    const command = [bin, ...args].map((a) => `'${a}'`).join(" ");
    return { file: "osascript", args: ["-e", `tell application "Terminal" to do script "${command}"`, "-e", 'tell application "Terminal" to activate'], verbatim: false };
  }
  return null;
}

export type Launch = (launch: TerminalLaunch, env: Env) => Promise<boolean>;

/** Starts the terminal on its own, so it stays open whatever the server does. */
const launchTerminal: Launch = (launch, env) =>
  new Promise((resolve) => {
    try {
      const child = spawn(launch.file, launch.args, {
        detached: true,
        stdio: "ignore",
        env: env as NodeJS.ProcessEnv,
        windowsVerbatimArguments: launch.verbatim,
        shell: false,
      });
      child.once("spawn", () => {
        child.unref();
        resolve(true);
      });
      child.once("error", () => resolve(false));
    } catch {
      resolve(false);
    }
  });

/** Opens the sign-in; false when this computer has no way to open a terminal from here. */
export async function openSignIn(engine: SignInEngine, bin: string, o: { platform?: string; env?: Env; launch?: Launch } = {}): Promise<boolean> {
  const env = signInEnv(engine, o.env ?? process.env);
  const launch = terminalLaunch(bin, signInArgs(engine), o.platform, env);
  if (!launch) return false;
  return (o.launch ?? launchTerminal)(launch, env);
}
