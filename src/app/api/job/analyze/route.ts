import { z } from "zod";
import { analyzeJob } from "@/lib/ai/pipeline";
import { MB } from "@/lib/server/body";
import { streamRoute } from "@/lib/server/ai";

export const maxDuration = 300;

// 400,000 characters of text fit in 4 MB even when every one is escaped in JSON.
export const POST = streamRoute(
  z.object({ text: z.string().max(400_000), url: z.string().max(2000).optional() }),
  (ctx, input) => analyzeJob(ctx, input),
  { maxBodyBytes: 4 * MB },
);
