import { matchKeywords } from "@/lib/ai/pipeline";
import { streamRoute } from "@/lib/server/ai";
import { matchRequest } from "@/lib/server/schemas";

export const maxDuration = 300;

export const POST = streamRoute(matchRequest, async (ctx, input) => ({ matches: await matchKeywords(ctx, input) }));
