import { z } from "zod";
import { toErrorBody } from "@/lib/ai/llm";
import { fetchJobPosting } from "@/lib/ingest/fetch-job";
import { checkAccess, jsonError } from "@/lib/server/access";
import { BAD_REQUEST } from "@/lib/server/ai";
import { KB, readJsonBody, RequestError } from "@/lib/server/body";

export const maxDuration = 60;

const schema = z.object({ url: z.string().min(4).max(2000) });

export async function POST(req: Request): Promise<Response> {
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  let body: unknown;
  try {
    // A 2,000-character address fits many times over.
    body = await readJsonBody(req, 16 * KB, "That web address is too long. Check the link, or paste the job description instead.");
  } catch (err) {
    return jsonError(err instanceof RequestError ? err.body : BAD_REQUEST);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return jsonError({ code: "bad_request", message: "Enter the web address of the job posting." });
  try {
    const job = await fetchJobPosting(parsed.data.url, { signal: req.signal });
    return Response.json(job, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    const error = toErrorBody(err);
    if (error.code === "internal") {
      console.error("[api] job fetch failed:", err);
      return jsonError({ code: "fetch_failed", message: "The posting could not be read from this link. Paste the job description instead." });
    }
    return jsonError(error);
  }
}
