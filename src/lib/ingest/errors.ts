import type { ApiErrorBody, ApiErrorCode } from "../api-types";

/**
 * An ingest failure that is safe to show to the user. API routes turn it into
 * a response with `jsonError(err.body)`.
 */
export class IngestError extends Error {
  readonly code: ApiErrorCode;
  constructor(code: ApiErrorCode, message: string, options?: { cause?: unknown }) {
    super(message, options);
    this.name = "IngestError";
    this.code = code;
  }

  get body(): ApiErrorBody {
    return { code: this.code, message: this.message };
  }
}
