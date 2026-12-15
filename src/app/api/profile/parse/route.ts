import { z } from "zod";
import { toErrorBody } from "@/lib/ai/llm";
import { parseProfile } from "@/lib/ai/pipeline";
import { extractTextInWorker } from "@/lib/ingest/isolated";
import { engineSubject } from "@/lib/engine-labels";
import { MAX_FILE_BYTES } from "@/lib/ingest/limits";
import { checkAccess, jsonError } from "@/lib/server/access";
import { BAD_REQUEST, engineSeconds, hostLimitedSeconds, ndjsonStream, resolveLlm } from "@/lib/server/ai";
import { MB, mediaTypeOf, readFormBody, readJsonBody } from "@/lib/server/body";

export const maxDuration = 300;

const textBody = z.object({ text: z.string().min(1).max(400_000) });

const FILE_TOO_LARGE = "That file is larger than 10 MB. Upload a smaller version.";

/** What the model's failures mean for a CV import (only the CV is sent). */
const WORDING = {
  truncated: "This CV is too long to read in one go. Try a shorter file, or paste just the main sections.",
  too_large: "This CV is too long for the AI model. Try a shorter file, or paste just the main sections.",
  refused: "The AI declined to read this CV. Check it for anything unusual and try again.",
};

/** Accepts a CV as an uploaded file (multipart "file") or as pasted text (JSON {text}). */
export async function POST(req: Request): Promise<Response> {
  const arrived = Date.now();
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  const llm = await resolveLlm(req);
  if ("code" in llm) return jsonError(llm);

  let input: { text: string; filename?: string; pdfBase64?: string; warnings?: string[] };
  try {
    if (mediaTypeOf(req) === "multipart/form-data") {
      // The file plus room for the form's own boundaries and headers.
      const file = (await readFormBody(req, MAX_FILE_BYTES + 1 * MB, FILE_TOO_LARGE)).get("file");
      if (!(file instanceof File)) return jsonError({ code: "bad_request", message: "Choose a CV file to upload." });
      if (file.size > MAX_FILE_BYTES) return jsonError({ code: "too_large", message: FILE_TOO_LARGE });
      const data = new Uint8Array(await file.arrayBuffer());
      // Parsed in a worker with a time and memory limit, so a hostile file cannot stall the server.
      const extracted = await extractTextInWorker(data, file.name, file.type, { signal: req.signal });
      // A scanned PDF has no text layer: let the model read the pages themselves.
      const needsPages = extracted.kind === "pdf" && (extracted.hasTextLayer === false || extracted.text.trim().length < 200);
      if (needsPages && llm.reads?.pdf === false) {
        return jsonError({
          code: "unsupported_file",
          message: `This PDF is a scan without selectable text, which ${engineSubject(llm.engine).replace(/^T/, "t")} cannot read. Upload a PDF with selectable text or a Word file, paste the text, or switch to Claude in Settings.`,
        });
      }
      input = {
        text: extracted.text,
        filename: file.name,
        warnings: extracted.warnings,
        pdfBase64: needsPages ? Buffer.from(data).toString("base64") : undefined,
      };
    } else {
      // 400,000 characters fit in 4 MB even when every one is escaped in JSON.
      const parsed = textBody.safeParse(await readJsonBody(req, 4 * MB, "This text is too long to import. Paste the CV itself, without other material."));
      if (!parsed.success) return jsonError({ code: "bad_request", message: "Paste the text of your CV." });
      input = { text: parsed.data.text, filename: "pasted-cv.txt" };
    }
  } catch (err) {
    const body = toErrorBody(err);
    return jsonError(body.code === "internal" ? BAD_REQUEST : body);
  }
  // The upload, the wait for a parser slot and the parse have used part of the
  // route's time: plan the model's time from what is left.
  return ndjsonStream(req, (s) => parseProfile({ llm, ...s }, input), hostLimitedSeconds(engineSeconds(llm, maxDuration)) - (Date.now() - arrived) / 1000, WORDING);
}
