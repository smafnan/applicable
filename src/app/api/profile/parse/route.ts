import { z } from "zod";
import { toErrorBody } from "@/lib/ai/llm";
import { parseProfile } from "@/lib/ai/pipeline";
import { extractTextFromFile, MAX_FILE_BYTES } from "@/lib/ingest/files";
import { checkAccess, jsonError } from "@/lib/server/access";
import { BAD_REQUEST, ndjsonStream, resolveLlm } from "@/lib/server/ai";

export const maxDuration = 300;

const textBody = z.object({ text: z.string().min(1).max(400_000) });

/** Accepts a CV as an uploaded file (multipart "file") or as pasted text (JSON {text}). */
export async function POST(req: Request): Promise<Response> {
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  const llm = resolveLlm(req);
  if ("code" in llm) return jsonError(llm);

  let input: { text: string; filename?: string; pdfBase64?: string; warnings?: string[] };
  try {
    if ((req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
      const file = (await req.formData()).get("file");
      if (!(file instanceof File)) return jsonError({ code: "bad_request", message: "Choose a CV file to upload." });
      if (file.size > MAX_FILE_BYTES) return jsonError({ code: "too_large", message: "That file is larger than 10 MB. Upload a smaller version." });
      const data = new Uint8Array(await file.arrayBuffer());
      const extracted = await extractTextFromFile(data, file.name, file.type);
      // A scanned PDF has no text layer: let the model read the pages themselves.
      const needsPages = extracted.kind === "pdf" && (extracted.hasTextLayer === false || extracted.text.trim().length < 200);
      input = {
        text: extracted.text,
        filename: file.name,
        warnings: extracted.warnings,
        pdfBase64: needsPages ? Buffer.from(data).toString("base64") : undefined,
      };
    } else {
      const parsed = textBody.safeParse(await req.json());
      if (!parsed.success) return jsonError({ code: "bad_request", message: "Paste the text of your CV." });
      input = { text: parsed.data.text, filename: "pasted-cv.txt" };
    }
  } catch (err) {
    const body = toErrorBody(err);
    return jsonError(body.code === "internal" ? BAD_REQUEST : body);
  }
  return ndjsonStream(req, (s) => parseProfile({ llm, ...s }, input));
}
