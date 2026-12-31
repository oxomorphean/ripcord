import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getJson } from "@/lib/server/fetch";

let server: Server;
let base = "";
let sent = 0;

beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === "/flood") {
      // Never ends by itself.
      const more = () => {
        while (!response.destroyed && response.write("x".repeat(65_536))) sent += 65_536;
        if (!response.destroyed) response.once("drain", more);
      };
      more();
    } else if (request.url === "/split") {
      const bytes = Buffer.from(JSON.stringify({ name: "Đà Nẵng €" }));
      // Cut in the middle of a letter.
      response.write(bytes.subarray(0, 10));
      setTimeout(() => response.end(bytes.subarray(10)), 20);
    } else if (request.url === "/elsewhere") {
      response.writeHead(302, { Location: "/split" }).end();
    } else if (request.url === "/words") {
      response.end("<html>");
    } else if (request.url === "/broken") {
      response.writeHead(502).end("<html>");
    }
    // Anything else is left hanging.
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.closeAllConnections();
  server.close();
});

describe("calls to other services", () => {
  it("stops reading an answer that does not end", async () => {
    await expect(getJson(`${base}/flood`, { maxBytes: 200_000 })).rejects.toThrow(
      "response_too_large",
    );
    expect(sent).toBeLessThan(20_000_000);
  });
  it("puts a letter back together that arrived in two parts", async () => {
    expect((await getJson(`${base}/split`)).body).toEqual({ name: "Đà Nẵng €" });
  });
  it("follows no redirect, waits no longer than told and takes only JSON", async () => {
    await expect(getJson(`${base}/elsewhere`)).rejects.toThrow();
    await expect(getJson(`${base}/silence`, { timeoutMs: 100 })).rejects.toThrow();
    await expect(getJson(`${base}/words`)).rejects.toThrow("response_not_json");
    expect(await getJson(`${base}/broken`)).toMatchObject({ status: 502, body: null });
  });
});
