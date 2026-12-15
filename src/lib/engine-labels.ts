import type { AiStatus } from "@/lib/hooks/use-ai-status";
import type { AiEngine } from "@/lib/types";

/** What each engine is called in the app. */
export const ENGINE_NAME: Record<AiEngine, string> = {
  "claude-plan": "Claude plan",
  "chatgpt-plan": "ChatGPT plan",
  "gemini-plan": "Gemini",
  local: "Local model",
  api: "Claude API key",
};

/** The engine as the subject of a sentence about what it cannot read, e.g. "The ChatGPT engine". */
export function engineSubject(engine: AiEngine | undefined): string {
  if (engine === "chatgpt-plan") return "The ChatGPT engine";
  if (engine === "gemini-plan") return "The Gemini engine";
  return "The local model";
}

function capitalised(word: string): string {
  return word ? word[0].toUpperCase() + word.slice(1) : "";
}

/**
 * One short line saying what drafts for the user right now, or what is still
 * missing. Shown in the side rail and at the top of Settings.
 */
export function engineLine(ai: Pick<AiStatus, "ready" | "needsAccessCode" | "needsKey" | "engine" | "server">, localModel = ""): string {
  if (ai.needsAccessCode) return "Enter access code";
  if (ai.ready === false) return ai.needsKey ? "Add an API key" : "Choose an AI engine";
  if (ai.engine === "claude-plan") {
    const plan = ai.server?.local?.claudePlan.plan;
    return plan ? `Claude ${capitalised(plan)} plan` : "Claude plan";
  }
  if (ai.engine === "chatgpt-plan") return "ChatGPT plan";
  if (ai.engine === "gemini-plan") return "Gemini · Google account";
  if (ai.engine === "local") {
    const model = localModel.trim() || ai.server?.local?.ollama.defaultModel || "";
    return model ? `On this computer · ${model}` : "On this computer";
  }
  if (ai.engine === "api") return "Claude API key";
  return "AI connected";
}

const CHECKED = "Every sentence is checked against your profile so nothing is invented.";

/**
 * How long the wait is likely to be, said under the progress display. The
 * figures for the plans and for a local model are from timed runs on a laptop
 * (docs/local-models.md); a local model depends heavily on the machine.
 */
export function waitNote(phase: "analyzing" | "generating", engine: AiEngine | null): string {
  if (phase === "analyzing") {
    return engine === "local" ? "A model on this computer takes two to three minutes for this step." : "This usually takes under a minute.";
  }
  if (engine === "local") return `A model on this computer takes several minutes. ${CHECKED}`;
  if (engine === "claude-plan") return `This usually takes three to four minutes. ${CHECKED}`;
  if (engine === "chatgpt-plan") return `This usually takes two to three minutes. ${CHECKED}`;
  if (engine === "gemini-plan") return `This can take a few minutes. ${CHECKED}`;
  return `This usually takes one to two minutes. ${CHECKED}`;
}
