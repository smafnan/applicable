import { connection } from "next/server";
import type { StatusResponse } from "@/lib/api-types";
import { accessCodeRequired } from "@/lib/server/access";
import { defaultModel } from "@/lib/server/ai";

export async function GET(): Promise<Response> {
  await connection(); // read the environment at request time, not at build time
  const body: StatusResponse = {
    serverKey: !!process.env.ANTHROPIC_API_KEY?.trim(),
    accessCodeRequired: accessCodeRequired(),
    defaultModel: defaultModel(),
  };
  return Response.json(body, { headers: { "Cache-Control": "no-store" } });
}
