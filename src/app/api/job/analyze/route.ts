import { z } from "zod";
import { analyzeJob } from "@/lib/ai/pipeline";
import { MB } from "@/lib/server/body";
import { streamRoute } from "@/lib/server/ai";

export const maxDuration = 300;

// Only the posting is sent here: the general advice to shorten "the job
// description or your profile" does not fit.
const JUST_THE_DESCRIPTION = "Paste just the job description, without the rest of the page, and try again.";

// 400,000 characters of text fit in 4 MB even when every one is escaped in JSON.
export const POST = streamRoute(
  z.object({ text: z.string().max(400_000), url: z.string().max(2000).optional() }),
  (ctx, input) => analyzeJob(ctx, input),
  {
    maxBodyBytes: 4 * MB,
    wording: {
      truncated: `The response was cut off because the posting is very long. ${JUST_THE_DESCRIPTION}`,
      too_large: `The posting is too long for the AI model. ${JUST_THE_DESCRIPTION}`,
      refused: "The AI declined to read this posting. Check it for anything unusual and try again.",
    },
  },
);
