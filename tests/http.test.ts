import { expect, it } from "vitest";
import { limit, readBody } from "@/lib/server/http";

it("stops reading a body at its limit", async () => {
  let sent = 0;
  const chunk = new Uint8Array(1_000_000).fill(32);
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      if (sent >= 100_000_000) return controller.close();
      sent += chunk.length;
      controller.enqueue(chunk);
    },
  });
  const request = new Request("http://x/api/swap", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body,
    duplex: "half",
  } as RequestInit);
  await expect(readBody(request, 2_000)).rejects.toThrow("too_large");
  expect(sent).toBeLessThan(5_000_000);
});

it("a made-up forwarding header does not get round the limit", () => {
  const ask = (i: number) =>
    new Request("http://x/", {
      // What a client writes itself, and what the nearest proxy adds.
      headers: { "x-forwarded-for": `10.0.${i >> 8}.${i & 255}, 203.0.113.7` },
    });
  expect(() => {
    for (let i = 0; i < 1_000; i += 1) limit(ask(i), "firm", 20);
  }).toThrow("slow_down");
});
