import { z } from "zod";
import { answer, limit, readBody, reply } from "@/lib/server/http";
import { Refusal, service } from "@/lib/server/service";

const ownerSchema = z.strictObject({
  type: z.literal("passkey"),
  credential_id: z.string().regex(/^[\w-]{8,1400}$/),
  public_key: z.string().regex(/^MFkwEwYHKoZIzj0CAQYIKoZIzj0DAQcDQgAE[\w-]{85}[AQgw]$/),
});

/** Arms a practice or wallet plan, or prepares an agent plan for its owner to sign. */
export function POST(request: Request) {
  return answer(async () => {
    limit(request, "arm", 10);
    const body = await readBody(request);
    if (body.practice === true) return reply(await service().practise(body.plan), 201);
    if (body.wallet === true) {
      const home = z.string().max(400).safeParse(body.returnTo);
      if (!home.success) throw new Refusal("bad_request");
      return reply(await service().hold({ plan: body.plan, returnTo: home.data.trim() }), 201);
    }
    const owner = ownerSchema.safeParse(body.owner);
    const returnTo = z.string().max(400).safeParse(body.returnTo);
    if (!owner.success || !returnTo.success) throw new Refusal("bad_request");
    // The site's own address goes into the passkey owner, never one the browser claims.
    const origin = process.env.RIPCORD_ORIGIN ?? new URL(request.url).origin;
    const prepared = await service().prepare({
      plan: body.plan,
      returnTo: returnTo.data.trim(),
      owner: { ...owner.data, rp_id: new URL(origin).hostname, origin },
    });
    return reply({ ...prepared, terms: terms() }, 201);
  });
}

/** The documents NEAR wants an owner to see, as "Name=https://…" pairs set by whoever runs this. */
function terms(): { name: string; url: string }[] {
  return (process.env.RIPCORD_TERMS ?? "").split(";").flatMap((entry) => {
    const [name, url] = [
      entry.slice(0, entry.indexOf("=")).trim(),
      entry.slice(entry.indexOf("=") + 1).trim(),
    ];
    return name && url.startsWith("https://") ? [{ name, url }] : [];
  });
}
