import { rewriteText } from "@/lib/ai/pipeline";
import { MB } from "@/lib/server/body";
import { streamRoute } from "@/lib/server/ai";
import { rewriteRequest } from "@/lib/server/schemas";

export const maxDuration = 120;

// The schema caps every field; the whole request stays far below 1 MB.
export const POST = streamRoute(rewriteRequest, (ctx, input) => rewriteText(ctx, input), { maxDurationSec: maxDuration, maxBodyBytes: 1 * MB });
