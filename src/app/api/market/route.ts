import { answer, reply } from "@/lib/server/http";
import { service } from "@/lib/server/service";

export const dynamic = "force-dynamic";

export function GET() {
  return answer(async () => reply(await service().market()));
}
