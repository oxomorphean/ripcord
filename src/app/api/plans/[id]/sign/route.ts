import { answer, open, readBody, reply } from "@/lib/server/http";

export function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  return answer(async () => {
    const { id } = await params;
    const current = open(request, id);
    const body = await readBody(request, 60_000);
    return reply(await current.sign(id, body.signed_data, body.accepted === true));
  });
}
