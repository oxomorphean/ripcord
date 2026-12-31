import { z } from "zod";
import { answer, limit, readBody, reply } from "@/lib/server/http";
import { Refusal, service } from "@/lib/server/service";

const ownerSchema = z.strictObject({
  type: z.literal("passkey"),
  credential_id: z.string().regex(/^[\w-]{8,1400}$/),
  public_key: z.string().regex(/^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[\w-]{85}[AQgw]$/),
});

/** Arms a practice plan, or prepares a live one for its owner to sign. */
export function POST(request: Request) {
  return answer(async () => {
    limit(request, "arm", 10);
    const body = await readBody(request);
    if (body.practice === true) return reply(await service().practise(body.plan), 201);
    const owner = ownerSchema.safeParse(body.owner);
    const returnTo = z.string().max(400).safeParse(body.returnTo);
    if (!owner.success || !returnTo.success) throw new Refusal("bad_request");
    // The site's own address goes into the passkey owner, never one the browser claims.
    const origin = process.env.RIPCORD_ORIGIN ?? new URL(request.url).origin;
    return reply(
      await service().prepare({
        plan: body.plan,
        returnTo: returnTo.data.trim(),
        owner: { ...owner.data, rp_id: new URL(origin).hostname, origin },
      }),
      201,
    );
  });
}
