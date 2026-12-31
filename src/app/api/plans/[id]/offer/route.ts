import { answer, open, reply } from "@/lib/server/http";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return answer(async () => {
    const { id } = await params;
    return reply(await open(request, id).offer(id));
  });
}
