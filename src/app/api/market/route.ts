import { market } from "@/lib/server/app";
import { answer, reply, shared } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export function GET() {
  return answer(async () => {
    const now = await market();
    return now.price === null ? reply(now) : shared(now, 3);
  });
}
