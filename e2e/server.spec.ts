import { expect, test } from "@playwright/test";
import { ADDRESS, HOME } from "./noir";

const pair = { to: ADDRESS, home: HOME };
const ask = { ask: "firm", amount: "5000000", into: "USDT", pair, room: 10 };

test("the server says why it refused", async ({ request }) => {
  const refuse = async (body: object, code: string, status = 400) => {
    const response = await request.post("/api/swap", { data: body });
    expect(await response.json()).toEqual({ error: code });
    expect(response.status()).toBe(status);
  };
  expect((await request.post("/api/swap", { data: ask })).ok()).toBe(true);
  await refuse({ ...ask, pair: { ...pair, home: "zs1xx" } }, "return_invalid");
  await refuse({ ...ask, pair: { ...pair, to: ADDRESS.slice(0, -1) + "4" } }, "address_checksum");
  await refuse({ ...ask, amount: "-1" }, "bad_request");
  await refuse({ ...ask, room: 60 }, "bad_request");
  await refuse({ ask: "status", address: "t1nobody" }, "bad_request");
  const other = await request.post("/api/swap", {
    data: ask,
    headers: { "Sec-Fetch-Site": "cross-site" },
  });
  expect(await other.json()).toEqual({ error: "other_site" });
});

test("without a partner key there are no plans on the server to find", async ({ request }) => {
  const response = await request.get("/api/plans/abcdefghijkl", {
    headers: { Authorization: `Bearer ${"a".repeat(43)}` },
  });
  expect(response.status()).toBe(503);
  expect(await response.json()).toEqual({ error: "no_partner_key" });
});
