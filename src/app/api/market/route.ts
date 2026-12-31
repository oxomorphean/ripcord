import { market } from "@/lib/server/app";
import { answer, reply } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export function GET() {
  return answer(async () => reply(await market()));
}
