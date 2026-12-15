#!/usr/bin/env node
/**
 * Starts Applicable on this computer and opens it in the browser.
 *
 *   node scripts/launch.mjs        (or: npm run app, or double-click Applicable.cmd)
 *
 * Builds first when there is no build yet or the source is newer than the
 * build. Listens on 127.0.0.1 only, so the Claude plan and local model
 * engines stay reachable from this computer alone.
 *
 * PORT picks another port. APPLICABLE_NO_BROWSER=1 starts without opening a browser.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const port = process.env.PORT?.trim() || "3000";
const url = `http://127.0.0.1:${port}`;
const next = join(root, "node_modules", "next", "dist", "bin", "next");

/** Newest modification time under a file or folder, in ms. */
function newest(path) {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  if (!stat.isDirectory()) return stat.mtimeMs;
  return readdirSync(path).reduce((latest, name) => Math.max(latest, newest(join(path, name))), 0);
}

function needsBuild() {
  const built = join(root, ".next", "BUILD_ID");
  if (!existsSync(built)) return true;
  const sources = ["src", "package.json", "next.config.ts"].map((name) => newest(join(root, name)));
  return Math.max(...sources) > statSync(built).mtimeMs;
}

/** True when Applicable already answers on the port. */
async function running() {
  try {
    const res = await fetch(`${url}/api/status`, { signal: AbortSignal.timeout(1500) });
    const body = await res.json();
    return res.ok && typeof body?.defaultModel === "string";
  } catch {
    return false;
  }
}

function openBrowser() {
  if (process.env.APPLICABLE_NO_BROWSER === "1") return;
  const [command, args] =
    process.platform === "win32" ? ["cmd", ["/c", "start", "", url]] : process.platform === "darwin" ? ["open", [url]] : ["xdg-open", [url]];
  spawn(command, args, { detached: true, stdio: "ignore" }).on("error", () => console.log(`Open ${url} in your browser.`)).unref();
}

if (await running()) {
  console.log(`Applicable is already running at ${url}.`);
  openBrowser();
  process.exit(0);
}

if (!existsSync(next)) {
  console.error("The app's packages are not installed yet. Run this once in this folder, then start again:\n\n  npm install\n");
  process.exit(1);
}

if (needsBuild()) {
  console.log("Preparing the app. This takes about a minute the first time and after an update.");
  const build = spawnSync(process.execPath, [next, "build"], { cwd: root, stdio: "inherit" });
  if (build.status !== 0) {
    console.error("\nThe app could not be prepared. The messages above say why.");
    process.exit(build.status ?? 1);
  }
}

const server = spawn(process.execPath, [next, "start", "-H", "127.0.0.1", "-p", port], { cwd: root, stdio: "inherit" });
server.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => server.kill());

for (let attempt = 0; attempt < 60; attempt++) {
  if (await running()) {
    console.log(`\nApplicable is ready at ${url}. Keep this window open while you use it; close it to stop the app.`);
    openBrowser();
    break;
  }
  await new Promise((resolve) => setTimeout(resolve, 1000));
}
