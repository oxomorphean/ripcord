import { answer, open, reply } from "@/lib/server/http";

export const dynamic = "force-dynamic";

export function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return answer(async () => {
    const { id } = await params;
    return reply(open(request, id).read(id));
  });
}
