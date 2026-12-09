import { z } from "zod";
import { toErrorBody } from "@/lib/ai/llm";
import { fetchJobPosting } from "@/lib/ingest/fetch-job";
import { checkAccess, jsonError } from "@/lib/server/access";
import { BAD_REQUEST } from "@/lib/server/ai";

export const maxDuration = 60;

const schema = z.object({ url: z.string().min(4).max(2000) });

export async function POST(req: Request): Promise<Response> {
  const denied = checkAccess(req);
  if (denied) return jsonError(denied);
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonError(BAD_REQUEST);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) return jsonError({ code: "bad_request", message: "Enter the web address of the job posting." });
  try {
    const job = await fetchJobPosting(parsed.data.url);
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
