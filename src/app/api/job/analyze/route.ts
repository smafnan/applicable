import { z } from "zod";
import { analyzeJob } from "@/lib/ai/pipeline";
import { streamRoute } from "@/lib/server/ai";

export const maxDuration = 300;

export const POST = streamRoute(z.object({ text: z.string().max(400_000), url: z.string().max(2000).optional() }), (ctx, input) =>
  analyzeJob(ctx, input),
);
