import { rewriteText } from "@/lib/ai/pipeline";
import { streamRoute } from "@/lib/server/ai";
import { rewriteRequest } from "@/lib/server/schemas";

export const maxDuration = 120;

export const POST = streamRoute(rewriteRequest, (ctx, input) => rewriteText(ctx, input), maxDuration);
