import { expect, test, type Page } from "@playwright/test";
import { ADDRESS, HOME, noir, trustStandIn } from "./noir";

/**
 * Somebody who presses, types and resizes at random, while the price jumps and the network fails.
 * Whatever they do, the page has to stay whole and every button has to stay in reach.
 */

const SENTENCES = [
  "12 ZEC, sell half at -10%, the rest at -20%",
  "2 ZEC, stop 900, target 1300",
  "10 ZEC, trail 12%",
  "Giữ 12 ZEC, giảm 15% thì bán",
  `5 ZEC, sell a third at -5%, a third at -10%, a third at -15%, for 2 weeks, to ${ADDRESS}`,
  "900000 ZEC, stop 10",
  "hello",
  "",
];
const SCREENS = [
  { width: 340, height: 640 },
  { width: 390, height: 780 },
  { width: 844, height: 390 },
  { width: 1280, height: 800 },
];
const SECONDS = 25;

/** The same numbers for the same seed. */
function dice(seed: number) {
  let state = seed;
  const roll = () => (state = (state * 48_271) % 2_147_483_647) / 2_147_483_647;
  return { roll, pick: <T>(from: T[]) => from[Math.floor(roll() * from.length)] };
}

async function storm(page: Page, roll: () => number) {
  let price = 1_000;
  await page.route("**/api/**", async (route) => {
    const luck = roll();
    if (luck < 0.08) return route.abort();
    if (luck < 0.13) return route.fulfill({ status: 500, json: { error: "server_error" } });
    if (luck < 0.16) return route.fulfill({ status: 502, body: "<html>bad gateway</html>" });
    if (luck < 0.18) return route.fulfill({ body: "" });
    if (!route.request().url().endsWith("/api/market")) return route.continue();
    price *= roll() < 0.08 ? 0.8 + roll() * 0.5 : 0.99 + roll() * 0.02;
    price = Math.min(4_000, Math.max(150, price));
    const known = roll() > 0.06;
    const sources = known ? ["Kraken", "Coinbase"] : [];
    const market = { at: 0, price: known ? price : null, sources, live: false, sealed: false };
    return route.fulfill({ json: market });
  });
}

/** What is wrong with the page as it stands. */
const faults = (page: Page) =>
  page.evaluate(() => {
    const found: string[] = [];
    const over = document.documentElement.scrollWidth - innerWidth;
    if (over > 0) found.push(`${over}px too wide`);
    const odd = /undefined|NaN|Infinity|\[object/.exec(document.body.innerText);
    if (odd) found.push(`says ${odd[0]}`);
    for (const node of document.querySelectorAll("button:enabled, a, input, textarea")) {
      const { x, y, width, height } = node.getBoundingClientRect();
      if (!width || node.closest("[inert]")) continue;
      const hit = document.elementFromPoint(x + width / 2, y + height / 2);
      if (hit && !node.contains(hit) && !hit.contains(node))
        found.push(`${node.textContent || node.tagName} is under ${hit.tagName}`);
    }
    // A chart cuts off what does not fit, so nothing would look too wide.
    for (const chart of document.querySelectorAll(".chart svg")) {
      const { left, right } = chart.getBoundingClientRect();
      for (const text of chart.querySelectorAll("text")) {
        const box = text.getBoundingClientRect();
        if (box.width && (box.left < left - 1 || box.right > right + 1))
          found.push(`${text.textContent} is cut off`);
      }
    }
    return found;
  });

for (const seed of [11, 12])
  test(`stays whole whatever happens (${seed})`, async ({ page }) => {
    test.setTimeout(90_000);
    const { roll, pick } = dice(seed);
    const log: string[] = [];
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(String(error)));
    if (seed % 2) await noir(page);
    await trustStandIn(page);
    await storm(page, dice(seed * 7).roll);
    // The server counts requests per address, and the other tests need their share.
    await page.setExtraHTTPHeaders({ "x-forwarded-for": `storm-${seed}` });
    await page.goto("/");
    await expect(page.locator("main[data-ready]")).toBeVisible();
    const act = async () => {
      const luck = roll();
      if (luck < 0.65) {
        // Outside links would only lead away from the page.
        const buttons = page.locator("button:enabled:visible");
        const button = buttons.nth(Math.floor(roll() * (await buttons.count())));
        log.push((await button.innerText({ timeout: 500 })).trim());
        await button.click({ timeout: 1_000 });
      } else if (luck < 0.78) {
        const text = pick(SENTENCES);
        log.push(`types "${text}"`);
        await page.locator("textarea").fill(text, { timeout: 500 });
      } else if (luck < 0.88) {
        log.push("fills in the addresses");
        await page.locator(".arm input").nth(0).fill(ADDRESS, { timeout: 500 });
        await page.locator(".arm input").nth(1).fill(HOME, { timeout: 500 });
      } else if (luck < 0.97) {
        const screen = pick(SCREENS);
        log.push(`${screen.width} wide`);
        await page.setViewportSize(screen);
      } else {
        log.push("reloads");
        await page.reload();
      }
    };
    const end = Date.now() + SECONDS * 1_000;
    while (Date.now() < end) {
      // What was there a moment ago may be gone by now. That is no fault of the page.
      await act().catch(() => {});
      await expect
        .poll(() => faults(page).catch(() => []), {
          message: `after: ${log.slice(-6).join(" > ")}`,
          timeout: 2_000,
        })
        .toEqual([]);
      expect(errors).toEqual([]);
    }
    expect(log.length).toBeGreaterThan(50);
  });
