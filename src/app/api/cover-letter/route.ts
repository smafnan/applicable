import { writeCoverLetter } from "@/lib/ai/pipeline";
import { streamRoute } from "@/lib/server/ai";
import { coverLetterRequest } from "@/lib/server/schemas";

export const maxDuration = 300;

export const POST = streamRoute(coverLetterRequest, (ctx, input) => writeCoverLetter(ctx, input));
