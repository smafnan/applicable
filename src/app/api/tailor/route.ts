import { tailorResume } from "@/lib/ai/pipeline";
import { streamRoute } from "@/lib/server/ai";
import { tailorRequest } from "@/lib/server/schemas";

export const maxDuration = 300;

export const POST = streamRoute(tailorRequest, (ctx, input) => tailorResume(ctx, input));
