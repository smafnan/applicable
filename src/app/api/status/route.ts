import { connection } from "next/server";
import { statusFor } from "@/lib/server/ai";

export async function GET(req: Request): Promise<Response> {
  await connection(); // read the environment at request time, not at build time
  return Response.json(await statusFor(req), { headers: { "Cache-Control": "no-store" } });
}
