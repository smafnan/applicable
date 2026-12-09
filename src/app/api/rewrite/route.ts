import { rewriteText } from "@/lib/ai/pipeline";
import { MB } from "@/lib/server/body";
import { streamRoute } from "@/lib/server/ai";
import { rewriteRequest } from "@/lib/server/schemas";

export const maxDuration = 120;

// The schema caps every field; the whole request stays far below 1 MB.
export const POST = streamRoute(rewriteRequest, (ctx, input) => rewriteText(ctx, input), {
  maxDurationSec: maxDuration,
  maxBodyBytes: 1 * MB,
  // One passage and the user's instruction: the only parts the user can shorten here.
  wording: {
    truncated: "The rewrite was cut off. Shorten the text or the instruction and try again.",
    too_large: "This text is too long for the AI model. Shorten it and try again.",
    refused: "The AI declined this rewrite. Check the text and the instruction for anything unusual and try again.",
  },
});
