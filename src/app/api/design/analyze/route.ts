import { analyzeDesign } from "@/lib/ai/pipeline";
import { pdfLayoutHintsInWorker } from "@/lib/ingest/isolated";
import { engineSubject } from "@/lib/engine-labels";
import { MAX_FILE_BYTES } from "@/lib/ingest/limits";
import { checkAccess, jsonError } from "@/lib/server/access";
import { BAD_REQUEST, engineSeconds, ndjsonStream, resolveLlm } from "@/lib/server/ai";
import { MB, readFormBody, RequestError } from "@/lib/server/body";

export const maxDuration = 300;

type Media = "application/pdf" | "image/png" | "image/jpeg" | "image/webp";

const FILE_TOO_LARGE = "That file is larger than 10 MB. Upload a smaller version.";

/** What the model's failures mean for a design sample (only the file is sent). */
const WORDING = {
  truncated: "This sample is too long to analyse in one go. Try a single-page sample, or an image of one page.",
  too_large: "This sample is too large for the AI model. Try a single-page sample, or an image of one page.",
  refused: "The AI declined to analyse this sample. Try a different file.",
};

/** Identify the file by its first bytes: the browser's declared type is not trusted. */
function sniff(data: Uint8Array): Media | null {
  const head = String.fromCharCode(...data.subarray(0, 12));
  if (head.startsWith("%PDF-")) return "application/pdf";
  if (head.startsWith("\x89PNG")) return "image/png";
  if (data[0] === 0xff && data[1] === 0xd8) return "image/jpeg";
  if (head.startsWith("RIFF") && head.slice(8, 12) === "WEBP") return "image/webp";
  return null;
}

/** Accepts a sample CV (multipart "file": PDF, PNG, JPG or WEBP) and returns its design. */
export async function POST(req: Request): Promise<Response> {
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  const llm = await resolveLlm(req);
  if ("code" in llm) return jsonError(llm);

  let data: Uint8Array;
  try {
    // The file plus room for the form's own boundaries and headers.
    const file = (await readFormBody(req, MAX_FILE_BYTES + 1 * MB, FILE_TOO_LARGE)).get("file");
    if (!(file instanceof File)) return jsonError({ code: "bad_request", message: "Choose a sample CV to upload." });
    if (file.size > MAX_FILE_BYTES) return jsonError({ code: "too_large", message: FILE_TOO_LARGE });
    data = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    return jsonError(err instanceof RequestError ? err.body : BAD_REQUEST);
  }
  const mediaType = sniff(data);
  if (!mediaType) {
    return jsonError({ code: "unsupported_file", message: "Upload the sample as a PDF or as an image (PNG, JPG or WEBP). For a Word file, save it as PDF first." });
  }
  if (mediaType === "application/pdf" && llm.reads?.pdf === false) {
    const message =
      llm.reads.image === false
        ? `${engineSubject(llm.engine)} works from text only, so it cannot copy a design. Switch to a Claude engine or the ChatGPT engine in Settings.`
        : `${engineSubject(llm.engine)} can only look at an image of the sample. Upload a PNG or JPG of the page, or switch to Claude in Settings.`;
    return jsonError({ code: "unsupported_file", message });
  }
  if (mediaType !== "application/pdf" && llm.reads?.image === false) {
    const message =
      llm.engine === "gemini-plan"
        ? "The Gemini engine works from text only, so it cannot copy a design. Switch to a Claude engine or the ChatGPT engine in Settings."
        : "This local model cannot read images, so it cannot copy a design. Pick a model that can in Settings, or switch to Claude.";
    return jsonError({ code: "unsupported_file", message });
  }
  return ndjsonStream(
    req,
    async (s) => {
      // Measurements from the PDF itself complement what the model sees. They are
      // taken in a worker with a time limit; a PDF that cannot be measured gets none.
      const hints = mediaType === "application/pdf" ? await pdfLayoutHintsInWorker(data, s.signal) : null;
      return analyzeDesign({ llm, ...s }, { base64: Buffer.from(data).toString("base64"), mediaType, hints });
    },
    engineSeconds(llm, maxDuration),
    WORDING,
  );
}
