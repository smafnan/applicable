/**
 * Browser client for the app's API. Long steps stream progress lines
 * (NDJSON) and end with a result or an error.
 */
import {
  ApiError,
  HEADER_ACCESS_CODE,
  HEADER_API_KEY,
  HEADER_ENGINE,
  HEADER_GPT_MODEL,
  HEADER_LOCAL_MODEL,
  HEADER_MODEL,
  type ApiErrorBody,
  type CoverLetterRequest,
  type CoverLetterResponse,
  type DesignAnalyzeResponse,
  type JobAnalyzeRequest,
  type JobAnalyzeResponse,
  type JobFetchResponse,
  type MatchRequest,
  type MatchResponse,
  type ProfileParseResponse,
  type RewriteRequest,
  type RewriteResponse,
  type SignInEngine,
  type SignInResponse,
  type StatusResponse,
  type StreamEvent,
  type TailorRequest,
  type TailorResponse,
} from "./api-types";

export interface Credentials {
  apiKey?: string;
  accessCode?: string;
  model?: string;
  /** The engine chosen in Settings ("auto" when absent). */
  engine?: string;
  /** The local model chosen in Settings. */
  localModel?: string;
  /** The ChatGPT plan's model chosen in Settings. */
  gptModel?: string;
}

export interface CallOptions {
  onProgress?: (stage: string, message: string) => void;
  signal?: AbortSignal;
}

let getCredentials: () => Credentials = () => ({});

/** Called once at startup so requests carry the user's current settings. */
export function configureApiClient(get: () => Credentials): void {
  getCredentials = get;
}

function authHeaders(): Record<string, string> {
  const c = getCredentials();
  const h: Record<string, string> = {};
  if (c.apiKey?.trim()) h[HEADER_API_KEY] = c.apiKey.trim();
  if (c.accessCode?.trim()) h[HEADER_ACCESS_CODE] = c.accessCode.trim();
  if (c.model?.trim()) h[HEADER_MODEL] = c.model.trim();
  if (c.engine?.trim()) h[HEADER_ENGINE] = c.engine.trim();
  // Header values are plain ASCII; a model tag always is.
  if (c.localModel?.trim() && /^[\w.\-/:]+$/.test(c.localModel.trim())) h[HEADER_LOCAL_MODEL] = c.localModel.trim();
  if (c.gptModel?.trim() && /^[\w.:-]+$/.test(c.gptModel.trim())) h[HEADER_GPT_MODEL] = c.gptModel.trim();
  return h;
}

export function isAbort(err: unknown): boolean {
  return err instanceof DOMException ? err.name === "AbortError" : err instanceof Error && err.name === "AbortError";
}

async function send(path: string, body: unknown, signal?: AbortSignal): Promise<Response> {
  const form = typeof FormData !== "undefined" && body instanceof FormData;
  try {
    return await fetch(path, {
      method: "POST",
      headers: form ? authHeaders() : { "Content-Type": "application/json", ...authHeaders() },
      body: form ? (body as FormData) : JSON.stringify(body),
      signal,
    });
  } catch (err) {
    if (isAbort(err)) throw err;
    throw new ApiError("internal", "Could not reach the server. Check your connection and try again.");
  }
}

async function failure(res: Response): Promise<ApiError> {
  try {
    const body = (await res.json()) as Partial<ApiErrorBody>;
    if (body && typeof body.code === "string" && typeof body.message === "string") return new ApiError(body.code, body.message);
  } catch {
    /* not JSON */
  }
  if (res.status === 413) return new ApiError("too_large", "That is too large to send. Use a smaller file or shorter text.");
  if (res.status === 504 || res.status === 408) return new ApiError("timeout", "The server took too long to answer. Please try again.");
  return new ApiError("internal", `The server answered with an error (${res.status}). Please try again.`);
}

async function postJson<T>(path: string, body: unknown, signal?: AbortSignal): Promise<T> {
  const res = await send(path, body, signal);
  if (!res.ok) throw await failure(res);
  return (await res.json()) as T;
}

/** Reads an NDJSON response to its end and returns the result event's data. */
export async function readStream<T>(res: Response, onProgress?: CallOptions["onProgress"]): Promise<T> {
  if (!res.ok || !res.body) throw await failure(res);
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let result: { data: T } | null = null;
  const handle = (line: string) => {
    const text = line.trim();
    if (!text) return;
    let event: StreamEvent<T>;
    try {
      event = JSON.parse(text) as StreamEvent<T>;
    } catch {
      return; // a damaged line is skipped; a missing result is reported below
    }
    if (event.type === "progress") {
      if (event.stage !== "heartbeat") onProgress?.(event.stage, event.message);
    } else if (event.type === "result") {
      result = { data: event.data };
    } else if (event.type === "error") {
      throw new ApiError(event.code, event.message);
    }
  };
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl: number;
      while ((nl = buffer.indexOf("\n")) >= 0) {
        handle(buffer.slice(0, nl));
        buffer = buffer.slice(nl + 1);
      }
    }
    handle(buffer + decoder.decode());
  } catch (err) {
    if (err instanceof ApiError || isAbort(err)) throw err;
    throw new ApiError("internal", "The connection was interrupted. Please try again.");
  } finally {
    reader.releaseLock?.();
  }
  if (!result) throw new ApiError("timeout", "The server stopped before finishing. Please try again.");
  return (result as { data: T }).data;
}

async function postStream<T>(path: string, body: unknown, opts: CallOptions = {}): Promise<T> {
  return readStream<T>(await send(path, body, opts.signal), opts.onProgress);
}

/** The photo is only ever used for rendering in the browser. */
function withoutPhoto<T extends { contact: { photo?: string } }>(doc: T): T {
  if (!doc.contact.photo) return doc;
  return { ...doc, contact: { ...doc.contact, photo: undefined } };
}

export const api = {
  async status(signal?: AbortSignal): Promise<StatusResponse> {
    let res: Response;
    try {
      // The access code goes along: where one is set, the server only says what this computer has installed to someone who knows it.
      const code = getCredentials().accessCode?.trim();
      res = await fetch("/api/status", { signal, cache: "no-store", headers: code ? { [HEADER_ACCESS_CODE]: code } : undefined });
    } catch (err) {
      if (isAbort(err)) throw err;
      throw new ApiError("internal", "Could not reach the server.");
    }
    if (!res.ok) throw await failure(res);
    return (await res.json()) as StatusResponse;
  },

  /** Opens Claude Code's or Codex's own sign-in in a terminal window on this computer. */
  signIn(engine: SignInEngine): Promise<SignInResponse> {
    return postJson<SignInResponse>("/api/engines/sign-in", { engine });
  },

  fetchJob(url: string, signal?: AbortSignal): Promise<JobFetchResponse> {
    return postJson<JobFetchResponse>("/api/job/fetch", { url }, signal);
  },

  analyzeJob(req: JobAnalyzeRequest, opts?: CallOptions): Promise<JobAnalyzeResponse> {
    return postStream<JobAnalyzeResponse>("/api/job/analyze", req, opts);
  },

  parseProfile(input: File | { text: string }, opts?: CallOptions): Promise<ProfileParseResponse> {
    if (typeof File !== "undefined" && input instanceof File) {
      const form = new FormData();
      form.append("file", input);
      return postStream<ProfileParseResponse>("/api/profile/parse", form, opts);
    }
    return postStream<ProfileParseResponse>("/api/profile/parse", input, opts);
  },

  match(req: MatchRequest, opts?: CallOptions): Promise<MatchResponse> {
    return postStream<MatchResponse>("/api/match", { ...req, profile: withoutPhoto(req.profile) }, opts);
  },

  async tailor(req: TailorRequest, opts?: CallOptions): Promise<TailorResponse> {
    const res = await postStream<TailorResponse>("/api/tailor", { ...req, profile: withoutPhoto(req.profile) }, opts);
    // Facts come back from the profile; the photo was never sent, so restore it here.
    return { ...res, resume: { ...res.resume, contact: { ...res.resume.contact, photo: req.profile.contact.photo } } };
  },

  coverLetter(req: CoverLetterRequest, opts?: CallOptions): Promise<CoverLetterResponse> {
    return postStream<CoverLetterResponse>("/api/cover-letter", { ...req, profile: withoutPhoto(req.profile), resume: withoutPhoto(req.resume) }, opts);
  },

  analyzeDesign(file: File, opts?: CallOptions): Promise<DesignAnalyzeResponse> {
    const form = new FormData();
    form.append("file", file);
    return postStream<DesignAnalyzeResponse>("/api/design/analyze", form, opts);
  },

  rewrite(req: RewriteRequest, opts?: CallOptions): Promise<RewriteResponse> {
    return postStream<RewriteResponse>("/api/rewrite", req, opts);
  },
};
