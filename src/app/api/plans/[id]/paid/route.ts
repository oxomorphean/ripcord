import { answer, open, readBody, reply } from "@/lib/server/http";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return answer(async () => {
    const { id } = await params;
    const current = open(request, id);
    const { tx } = await readBody(request, 2_000);
    return reply(
      await current.paid(id, typeof tx === "string" && /^[0-9a-f]{64}$/i.test(tx) ? tx : null),
    );
  });
}
