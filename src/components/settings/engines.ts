import type { GptModelInfo, LocalEnginesStatus, LocalModelInfo, PlanUsage } from "@/lib/api-types";
import type { EngineChoice } from "@/lib/types";

/** The local model suggested to someone who has none yet (see docs/local-models.md). */
export const SUGGESTED_LOCAL_MODEL = "qwen3.5:9b";

export interface EngineOption {
  value: EngineChoice;
  label: string;
  description: string;
  status: { text: string; tone: "matched" | "attention" | "neutral" };
  ready: boolean;
}

function capitalised(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

function percent(share: number): string {
  return `${Math.round(Math.min(1, Math.max(0, share)) * 100)}%`;
}

/**
 * How much of the plan's allowance is used, in a sentence; null when Claude
 * Code has not reported it yet (it does so with the first draft).
 */
export function usageLine(usage: PlanUsage | null): string | null {
  if (!usage) return null;
  const parts = [
    usage.session === null ? "" : `${percent(usage.session)} of the current 5-hour limit`,
    usage.week === null ? "" : `${percent(usage.week)} of this week’s limit`,
  ].filter(Boolean);
  return parts.length ? `Used so far: ${parts.join(" and ")}.` : null;
}

export function planOption(plan: LocalEnginesStatus["claudePlan"]): EngineOption {
  const base = { value: "claude-plan" as const, label: "Your Claude plan" };
  if (!plan.installed) {
    return {
      ...base,
      ready: false,
      status: { text: "Not installed", tone: "neutral" },
      description: "Uses the Claude Code app on this computer, signed in with your Claude account. Install Claude Code, sign in, then check again.",
    };
  }
  if (!plan.signedIn) {
    return {
      ...base,
      ready: false,
      status: { text: "Signed out", tone: "attention" },
      description: "Claude Code is installed but signed out. Choose “Sign in with Claude” below and finish in the window that opens.",
    };
  }
  const name = plan.plan ? `${capitalised(plan.plan)} plan` : "Claude plan";
  const usage = usageLine(plan.usage);
  return {
    ...base,
    ready: true,
    status: { text: "Ready", tone: "matched" },
    description: `Signed in on this computer (${name}). No API key needed. Drafting counts toward your plan’s usage limits.${usage ? ` ${usage}` : ""}`,
  };
}

export function chatgptOption(plan: LocalEnginesStatus["chatgptPlan"], chosenModel: string): EngineOption {
  const base = { value: "chatgpt-plan" as const, label: "Your ChatGPT plan" };
  if (!plan.installed) {
    return {
      ...base,
      ready: false,
      status: { text: "Not installed", tone: "neutral" },
      description: "Uses OpenAI’s Codex app on this computer, signed in with your ChatGPT account. Install it with “npm install -g @openai/codex”, then check again.",
    };
  }
  if (!plan.signedIn) {
    return {
      ...base,
      ready: false,
      status: { text: "Signed out", tone: "attention" },
      description: "Codex is installed but not signed in with ChatGPT. Choose “Sign in with ChatGPT” below and finish in the window that opens.",
    };
  }
  const named = chosenModel.trim();
  if (named && !plan.models.some((m) => m.id === named)) {
    return {
      ...base,
      ready: false,
      status: { text: "Model missing", tone: "attention" },
      description: `Your plan no longer offers the model you chose, ${named}. Pick another one below.`,
    };
  }
  return {
    ...base,
    ready: true,
    status: { text: "Ready", tone: "matched" },
    description: "Signed in on this computer with ChatGPT. No API key needed. Drafting counts toward your plan’s usage limits.",
  };
}

export function geminiOption(plan: LocalEnginesStatus["geminiPlan"] | undefined): EngineOption {
  const base = { value: "gemini-plan" as const, label: "Your Google account (Gemini)" };
  if (!plan?.installed) {
    return {
      ...base,
      ready: false,
      status: { text: "Not installed", tone: "neutral" },
      description: "Uses Google’s Gemini app on this computer, signed in with your Google account. Install it with “npm install -g @google/gemini-cli”, then check again.",
    };
  }
  if (!plan.signedIn) {
    return {
      ...base,
      ready: false,
      status: { text: "Signed out", tone: "attention" },
      description: "Gemini is installed but not signed in with Google. Choose “Sign in with Google” below, and pick the Google sign-in in the window that opens.",
    };
  }
  return {
    ...base,
    ready: true,
    status: { text: "Ready", tone: "matched" },
    description: "Signed in on this computer with Google. No API key needed. Works from text only, and drafting counts toward your account’s Gemini limits.",
  };
}

export function localOption(ollama: LocalEnginesStatus["ollama"], chosenModel: string): EngineOption {
  const base = { value: "local" as const, label: "A model on this computer" };
  if (!ollama.running) {
    return {
      ...base,
      ready: false,
      status: { text: "Not running", tone: "neutral" },
      description: "Runs with Ollama, entirely on this computer. Install Ollama from ollama.com and start it, then check again.",
    };
  }
  if (ollama.models.length === 0) {
    return {
      ...base,
      ready: false,
      status: { text: "No model yet", tone: "attention" },
      description: `Ollama is running but has no model. In a terminal, run “ollama pull ${SUGGESTED_LOCAL_MODEL}”, then check again.`,
    };
  }
  const named = chosenModel.trim();
  if (named && !ollama.models.some((m) => m.name === named)) {
    return {
      ...base,
      ready: false,
      status: { text: "Model missing", tone: "attention" },
      description: `The model you chose, ${named}, is no longer installed. Pick another one below.`,
    };
  }
  return {
    ...base,
    ready: true,
    status: { text: "Ready", tone: "matched" },
    description: "Nothing leaves this computer, and there is no account or usage limit. Slower than Claude, and less exact with long postings.",
  };
}

export function apiOption(hasOwnKey: boolean, serverKey: boolean): EngineOption {
  const ready = hasOwnKey || serverKey;
  return {
    value: "api",
    label: "Claude API key",
    ready,
    status: ready ? { text: "Ready", tone: "matched" } : { text: "No key yet", tone: "neutral" },
    description: serverKey && !hasOwnKey ? "This app has its own key, so there is nothing to add. You can still use your own." : "A pay-as-you-go key from console.anthropic.com, billed per use. Separate from a Claude plan.",
  };
}

export function autoOption(options: readonly EngineOption[]): EngineOption {
  const first = options.find((o) => o.ready);
  return {
    value: "auto",
    label: "Automatic",
    ready: !!first,
    status: first ? { text: `Picks: ${first.label.replace(/^(Your|A) /, "").replace(/^\w/, (c) => c.toUpperCase())}`, tone: "matched" } : { text: "Nothing ready yet", tone: "attention" },
    description: "Uses the first one that is ready: your Claude plan, then your ChatGPT plan, then your Google account, then an API key, then a model on this computer.",
  };
}

/** The choices of the engine picker, in the order they are shown. */
export function engineOptions(local: LocalEnginesStatus, input: { apiKey: string; serverKey: boolean; localModel: string; gptModel?: string }): EngineOption[] {
  const api = apiOption(!!input.apiKey.trim(), input.serverKey);
  const plan = planOption(local.claudePlan);
  const gpt = chatgptOption(local.chatgptPlan, input.gptModel ?? "");
  const gemini = geminiOption(local.geminiPlan);
  const onDevice = localOption(local.ollama, input.localModel);
  // Shown in the order "Automatic" tries them, which is the server's order.
  const inOrder = [plan, gpt, gemini, api, onDevice];
  return [autoOption(inOrder), ...inOrder];
}

/** Entries for the ChatGPT model select. "auto" stands for Codex's own default. */
export function gptModelOptions(models: readonly GptModelInfo[]): Array<{ value: string; label: string; description: string }> {
  return [
    { value: "auto", label: "Codex default", description: "The model Codex recommends" },
    ...models.map((m, i) => ({ value: m.id, label: m.name, description: i === 0 ? `${m.id} · listed first by Codex` : m.id })),
  ];
}

export function formatModelSize(bytes: number): string {
  return bytes >= 1e9 ? `${(bytes / 1e9).toFixed(1)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;
}

/** Entries for the local-model select. "auto" stands for the server's pick. */
export function localModelOptions(models: readonly LocalModelInfo[], defaultModel: string | null): Array<{ value: string; label: string; description: string }> {
  return [
    { value: "auto", label: defaultModel ? `Automatic (${defaultModel})` : "Automatic", description: "The most capable model installed" },
    ...models.map((m) => ({
      value: m.name,
      label: m.name,
      description: [formatModelSize(m.sizeBytes), m.parameters ? `${m.parameters} parameters` : "", m.vision ? "reads images" : "text only"].filter(Boolean).join(" · "),
    })),
  ];
}
