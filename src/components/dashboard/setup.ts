import type { AiStatus } from "@/lib/hooks/use-ai-status";

export interface ConnectStep {
  /** Shown with a tick. An unknown status counts as done, as everywhere else: drafting stays available. */
  done: boolean;
  text: string;
  /** Label of the link to Settings while the step is still to do; null once done. */
  cta: string | null;
}

/** The dashboard's "Connect Claude" setup step, worded for how this app reaches Claude. */
export function connectStep(ai: Pick<AiStatus, "ready" | "needsKey" | "needsAccessCode" | "keySource" | "server"> & Partial<Pick<AiStatus, "needsEngine" | "engine">>): ConnectStep {
  if (ai.needsEngine && !ai.needsAccessCode) {
    return {
      done: false,
      text: "Choose how Applicable reads postings and drafts for you: your Claude or ChatGPT plan, your Google account, an API key, or a model on this computer.",
      cta: "Choose an engine",
    };
  }
  if (ai.engine === "claude-plan" && !ai.needsAccessCode) {
    const plan = ai.server?.local?.claudePlan.plan;
    return { done: true, text: `Connected through your Claude ${plan ? `${plan[0].toUpperCase()}${plan.slice(1)} ` : ""}plan on this computer. No API key needed.`, cta: null };
  }
  if (ai.engine === "chatgpt-plan" && !ai.needsAccessCode) {
    return { done: true, text: "Connected through your ChatGPT plan on this computer. No API key needed.", cta: null };
  }
  if (ai.engine === "gemini-plan" && !ai.needsAccessCode) {
    return { done: true, text: "Connected through your Google account (Gemini) on this computer. No API key needed.", cta: null };
  }
  if (ai.engine === "local" && !ai.needsAccessCode) {
    return { done: true, text: "Drafting with a model on this computer. Nothing leaves it, and no account is needed.", cta: null };
  }
  if (ai.needsKey && ai.needsAccessCode) {
    return {
      done: false,
      text: "In Settings, add your Claude API key and the access code you were given, so Applicable can read postings and draft for you. Both stay in this browser.",
      cta: "Add key and code",
    };
  }
  if (ai.needsKey) {
    return { done: false, text: "Add your Claude API key so Applicable can read postings and draft for you. It stays in this browser.", cta: "Add API key" };
  }
  if (ai.needsAccessCode) {
    const text =
      ai.keySource === "user"
        ? "Your API key is saved, but this app is also protected by an access code. Enter the code you were given in Settings."
        : ai.engine === "claude-plan" || ai.engine === "chatgpt-plan" || ai.engine === "gemini-plan" || ai.engine === "local" || ai.needsEngine
          ? "This app is protected by an access code. Enter the code you were given in Settings."
          : "This app has its own Claude key, protected by an access code. Enter the code you were given in Settings.";
    return { done: false, text, cta: "Enter access code" };
  }
  if (ai.keySource === "user") return { done: true, text: "Connected with your own Claude API key. It stays in this browser.", cta: null };
  if (ai.keySource === "server") {
    const text = ai.server?.accessCodeRequired
      ? "This app has its own Claude key, and your access code is saved in this browser. There is nothing else to add."
      : "This app has its own Claude key, so there is nothing to add. You can still use your own key in Settings.";
    return { done: true, text, cta: null };
  }
  return { done: ai.ready !== false, text: "Applicable reads postings and drafts with Claude. You can check the connection in Settings.", cta: null };
}
