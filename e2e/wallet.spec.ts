import { expect, test, type Page } from "@playwright/test";
import { ADDRESS, HOME, changePurse, noir, noirCalls, noirWindows, trustStandIn } from "./noir";

async function tryToArm(page: Page, text = "2 ZEC, sell if it drops 60%, into USDT") {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill(text);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByText("Your ZEC stays in your wallet")).toBeVisible();
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("If the swap fails, ZEC comes back to").fill(HOME);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
}

async function hold(page: Page, text?: string) {
  await trustStandIn(page);
  await tryToArm(page, text);
  await expect(page.locator(".state")).toContainText("Watching");
  await expect(page.locator(".state")).toContainText("ZEC in your wallet");
}

/** A price of the test's own. What comes back makes it fall, and lets the level stay broken. */
async function ownMarket(page: Page) {
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  return async (price: number) => {
    market.price = price;
    await expect(page.locator(".now-price")).toContainText(price.toLocaleString("en-US"), {
      timeout: 15_000,
    });
    await expect(page.locator(".state")).toContainText("Past the level");
    await page.clock.fastForward(25_000);
  };
}

test("NoirWallet opens with the sale filled in, and the dollars land", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await noir(page);
  await hold(page);
  // Nothing but a silent look at whether the wallet knows this site.
  expect((await noirCalls(page)).map((call) => call.method)).toEqual(["zcash_getAccounts"]);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.locator(".sale")).toContainText("On its way");
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  // The wallet turned the first one down, because it did not know this site yet.
  expect(pays).toHaveLength(2);
  expect(await noirWindows(page)).toEqual(["connect", "pay"]);
  expect(pays[1].params).toEqual([
    { to: expect.stringMatching(/^t1/), amount: "2", fundingSource: "shielded" },
  ]);
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  await expect(page.getByRole("link", { name: "See on BscScan" })).toBeVisible();
  await expect(page).toHaveTitle(/^Sold .* USDT/);
  // Nothing is left to watch or to stop, also while the chain has yet to confirm the payout.
  await expect(page.locator(".state")).toContainText("Finished");
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  expect(errors).toEqual([]);
});

test("says how a plan with steps is paid before it is armed", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill("12 ZEC, sell half at -10%, the rest at -20%");
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByText("you pay each step to its own one-time address")).toBeVisible();
  await page.getByRole("button", { name: "Back" }).click();
  await page.getByLabel("Your plan").fill("12 ZEC, sell at -60% or at +90%");
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByText("you pay 12 ZEC to a one-time address")).toBeVisible();
});

test("any other wallet can pay the same address", async ({ page }) => {
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page).toHaveTitle(/Approve/);
  await page.getByRole("button", { name: "Approve the sale" }).click();
  const address = page.locator(".deposit code");
  await expect(address).toHaveText(/^t1/);
  await expect(page.getByRole("img", { name: "Scan to pay" })).toBeVisible();
  await expect(page.getByRole("link", { name: "Open wallet" })).toHaveAttribute(
    "href",
    `zcash:${await address.textContent()}?amount=2`,
  );
  const known = await address.textContent();
  await page.getByRole("button", { name: "I have sent it" }).click();
  await expect(page.locator(".sale")).toContainText("Looking for your payment");
  await expect(page.locator(".deposit")).toHaveCount(0);
  // Said by mistake: the same address comes back, not a second one.
  await page.getByRole("button", { name: "I have not sent it" }).click();
  await expect(address).toHaveText(known!);
});

test("a large sale still fits into the picture", async ({ page }) => {
  await hold(page, "99 ZEC, sell if it drops 60%, into USDT");
  await page.getByRole("button", { name: "Sell now" }).click();
  const money = page.locator(".chart .level-money");
  await expect(money).toHaveText(/^≈ [\d,]{6,7}USDT$/);
  const [text, chart] = [await money.boundingBox(), await page.locator(".chart").boundingBox()];
  expect(text!.x + text!.width).toBeLessThanOrEqual(chart!.x + chart!.width);
});

test("says the exact amount to send, however odd", async ({ page }) => {
  await hold(page, "1.23454321 ZEC, sell if it drops 60%, into USDT");
  await page.getByRole("button", { name: "Sell now" }).click();
  await page.getByRole("button", { name: "Approve the sale" }).click();
  await expect(page.getByText("Send 1.23454321 ZEC")).toBeVisible();
  await expect(page.getByRole("link", { name: "Open wallet" })).toHaveAttribute(
    "href",
    /amount=1\.23454321$/,
  );
});

test("a payment can still be announced once its address has gone stale", async ({ page }) => {
  await page.clock.install();
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await page.getByRole("button", { name: "Approve the sale" }).click();
  await expect(page.locator(".deposit code")).toHaveText(/^t1/);
  await page.clock.fastForward(5 * 60_000);
  await expect(page.getByRole("button", { name: "New address" })).toBeVisible();
  await page.getByRole("button", { name: "I have sent it" }).click();
  await expect(page.locator(".sale")).toContainText("Looking for your payment");
  await page.clock.fastForward(3 * 60_000);
  await expect(page.locator(".sale")).toContainText(/, 3 (of about \d+ min|min so far)/);
  // Stopping now keeps following it, and leaves nothing to press by mistake.
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await page.clock.runFor(6_000);
  await expect(
    page.getByText("The payment under way still arrives at your address."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Stop", exact: true })).toHaveCount(0);
  await expect(page.locator(".state")).not.toContainText("until");
});

for (const [name, reply] of [
  ["answers without an id", "Promise.resolve({ ok: true })"],
  ["breaks after it was asked", "Promise.reject(new Error('Port closed'))"],
])
  test(`never says that nothing was sent when the wallet ${name}`, async ({ page }) => {
    await noir(page);
    await page.addInitScript(`{
      const { zcash } = window.noirwallet;
      const known = zcash.request;
      zcash.request = (args) => (args.method === "zcash_sendTransaction" ? ${reply} : known(args));
    }`);
    await hold(page);
    await page.getByRole("button", { name: "Sell now" }).click();
    await expect(
      page.getByText(/Looking for your payment|Look there before you pay again/),
    ).toBeVisible();
    await expect(page.getByText("NoirWallet sent nothing.")).toHaveCount(0);
  });

test("hands over NEAR's signed quote when a swap failed", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.route("**/api/swap", async (route) => {
    const body = route.request().postDataJSON() as { ask: string };
    if (body.ask !== "status") return route.fallback();
    await route.fulfill({ json: { state: "failed", amountOut: null, tx: null } });
  });
  await noir(page);
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByText("has not sent the ZEC back yet")).toBeVisible({ timeout: 30_000 });
  await expect(page).toHaveTitle(/Swap failed/);
  await expect(page.locator(".state")).toContainText("Needs you");
  await expect(page.getByRole("button", { name: "Sell again" })).toHaveCount(0);
  await page.getByRole("button", { name: "Copy the signed quote" }).click();
  await expect(page.getByRole("button", { name: "Copied" })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  const [paid] = (await noirCalls(page)).filter((x) => x.method === "zcash_sendTransaction");
  expect(JSON.parse(copied)).toMatchObject({
    quote: { depositAddress: (paid.params![0] as { to: string }).to },
    quoteRequest: { recipient: ADDRESS.toLowerCase(), refundTo: HOME },
    signature: expect.stringMatching(/^ed25519:/),
  });
});

test("shows no address, and opens no wallet, once the address was changed", async ({ page }) => {
  await page.route("**/api/swap", async (route) => {
    const answer = await route.fetch();
    const body = (await answer.json()) as { quote?: { depositAddress: string } };
    if (body.quote) body.quote.depositAddress = HOME;
    await route.fulfill({ response: answer, json: body });
  });
  await noir(page);
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByText("that NEAR did not sign")).toBeVisible();
  await expect(page.locator(".deposit")).toHaveCount(0);
  const paid = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  expect(paid).toEqual([]);
});

test("does not arm when quotes are signed by anybody but NEAR", async ({ page }) => {
  await tryToArm(page);
  await expect(page.getByText("NEAR's signature does not check out")).toBeVisible();
  await expect(page.locator(".state")).toHaveCount(0);
});

test("does not arm on a device with the wrong time", async ({ page }) => {
  await page.clock.install({ time: new Date(Date.now() - 5 * 3_600_000) });
  await trustStandIn(page);
  await tryToArm(page);
  await expect(page.getByText("This device's clock is wrong")).toBeVisible();
});

test("does not arm in a browser that cannot check NEAR's signature", async ({ page }) => {
  await page.addInitScript(() => {
    crypto.subtle.importKey = () => Promise.reject(new Error("unknown algorithm"));
  });
  await tryToArm(page);
  await expect(page.getByText("too old to check NEAR's signature")).toBeVisible();
});

test("sells again, through a new address, what NEAR sent back", async ({ page }) => {
  let refused = "";
  await page.route("**/api/swap", async (route) => {
    const body = route.request().postDataJSON() as { ask: string; address?: string };
    if (body.ask !== "status") return route.fallback();
    refused ||= body.address!;
    if (body.address !== refused) return route.fallback();
    await route.fulfill({ json: { state: "refunded", amountOut: null, tx: null } });
  });
  await noir(page, { known: true });
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByText("sent the ZEC to your return address")).toHaveCount(1, {
    timeout: 30_000,
  });
  await expect(page).toHaveTitle(/ZEC came back/);
  // No money may stand anywhere, for the owner or for anybody else.
  await expect(page.locator(".sale-money")).toHaveText("2 ZEC");
  await expect(page.locator(".held-line, .level-money, .wash")).toHaveCount(0);
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".outside")).toContainText("2 ZEC came back");
  await expect(page.locator(".outside")).toContainText("Nothing so far.");
  await expect(page.locator(".outside")).toContainText("saw the amount and your addresses");
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("button", { name: "Sell again" }).click();
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  await expect(page.getByText("sent the ZEC to your return address")).toHaveCount(0);
  const paid = (await noirCalls(page))
    .filter((call) => call.method === "zcash_sendTransaction")
    .map((call) => (call.params![0] as { to: string }).to);
  expect(paid).toHaveLength(2);
  expect(paid[0]).toBe(refused);
  expect(paid[1]).not.toBe(refused);
});

test("two windows with one plan open the wallet once", async ({ page, context }) => {
  // Two tabs of one window are never both visible. Two windows side by side are.
  await context.addInitScript(() => {
    Object.defineProperty(document, "visibilityState", { value: "visible" });
  });
  await noir(page);
  await hold(page);
  const other = await context.newPage();
  await noir(other);
  await other.emulateMedia({ reducedMotion: "reduce" });
  await other.goto("/");
  await expect(other.locator(".state")).toContainText("Watching");
  const both = [page, other];
  // A wallet that shows its window and waits.
  for (const one of both)
    await one.evaluate(() => {
      const { zcash } = (
        window as unknown as { noirwallet: { zcash: { request: (a: object) => unknown } } }
      ).noirwallet;
      const known = zcash.request;
      zcash.request = (args) => {
        const answer = known(args);
        const sends = (args as { method: string }).method === "zcash_sendTransaction";
        return sends ? new Promise(() => {}) : answer;
      };
    });
  // A slow quote, so that both windows learn of the sale before either has opened the wallet.
  await context.route("**/api/swap", async (route) => {
    await new Promise((done) => setTimeout(done, 6_000));
    await route.continue();
  });
  await page.getByRole("button", { name: "Sell now" }).click();
  const pays = async () => {
    const calls = (await Promise.all(both.map(noirCalls))).flat();
    return calls.filter((call) => call.method === "zcash_sendTransaction").length;
  };
  await expect.poll(pays, { timeout: 20_000 }).toBeGreaterThan(0);
  // Long enough for the other window to notice the sale too.
  await other.waitForTimeout(6_500);
  expect(await pays()).toBe(1);
  const hint = "Look there before you pay again";
  const shown = await Promise.all(both.map((one) => one.getByText(hint).count()));
  expect(shown.reduce((sum, n) => sum + n)).toBe(1);
});

test("saying no in the wallet sends nothing and can be tried again", async ({ page }) => {
  await noir(page);
  await page.addInitScript(() => {
    const zcash = (
      window as unknown as { noirwallet: { zcash: { request: (a: object) => Promise<unknown> } } }
    ).noirwallet.zcash;
    const known = zcash.request;
    zcash.request = (args) =>
      (args as { method: string }).method === "zcash_sendTransaction"
        ? Promise.reject(new Error("user rejected"))
        : known(args);
  });
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(
    page.getByRole("alert").filter({ hasText: "NoirWallet sent nothing." }),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: "Sell with NoirWallet" })).toBeEnabled();
  await page.getByRole("button", { name: "Stop", exact: true }).click();
  await expect(page.locator(".state")).toContainText("Stopped");
});

test("reaches the wallet again after Chrome has updated it", async ({ page }) => {
  await noir(page, { known: true });
  await hold(page);
  await changePurse(page, { updated: true });
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "has updated itself" })).toBeVisible();
  await page.getByRole("button", { name: "Sell with NoirWallet" }).click();
  // The page loads anew and the wallet opens once, with the same sale.
  await expect(page.locator(".sale")).toContainText("On its way");
  expect(await noirWindows(page)).toEqual(["pay"]);
});

test("waits for the change of the sale before instead of selling less", async ({ page }) => {
  await page.clock.install();
  const fall = await ownMarket(page);
  await noir(page, { known: true, shielded: 12.1, slowChange: true });
  await hold(page, "12 ZEC, sell half at -10%, the rest at -20%");
  await fall(880);
  const [first, second] = [page.locator(".sale").nth(0), page.locator(".sale").nth(1)];
  await expect(first).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  await fall(780);
  await expect(page.getByRole("alert").filter({ hasText: "still confirming" })).toBeVisible({
    timeout: 15_000,
  });
  await expect(page.getByRole("button", { name: /^Sell [\d.]+ ZEC/ })).toHaveCount(0);
  await changePurse(page, { shielded: 6.09 });
  await page.getByRole("button", { name: "Sell with NoirWallet" }).click();
  await expect(second).toHaveAttribute("data-stage", "paying", { timeout: 15_000 });
});

test("opened again, the page asks for the click that lets it ring", async ({ page, context }) => {
  await hold(page);
  await expect(page.getByText("Click anywhere once")).toHaveCount(0);
  await page.close();
  // Playwright counts as a visitor's touch whenever it looks at a page, so this one says it had none.
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "userActivation", { value: { hasBeenActive: false } });
  });
  const next = await context.newPage();
  await next.goto("/");
  await expect(next.locator(".state")).toContainText("Watching");
  const hint = next.getByText("Click anywhere once");
  await expect(hint).toBeVisible();
  await next.locator(".chart").click();
  await expect(hint).toHaveCount(0);
});

test("a reload while the wallet is asking does not ask twice", async ({ page }) => {
  await noir(page);
  await page.addInitScript(() => {
    const zcash = (
      window as unknown as { noirwallet: { zcash: { request: (a: object) => Promise<unknown> } } }
    ).noirwallet.zcash;
    const known = zcash.request;
    zcash.request = (args) => {
      void known(args);
      return (args as { method: string }).method === "zcash_sendTransaction"
        ? new Promise(() => {})
        : known(args);
    };
  });
  const pays = async () =>
    (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction").length;
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect.poll(pays).toBeGreaterThan(0);
  await page.reload();
  await expect(page.getByText("Look there before you pay again")).toBeVisible();
  expect(await pays()).toBe(0);
  await expect(page.getByRole("button", { name: "Sell with NoirWallet" })).toBeEnabled();
});

test("asks at once, also while the page shows what others see", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const heard = { times: 0 };
    const known = AudioContext.prototype.close;
    AudioContext.prototype.close = function () {
      heard.times += 1;
      return known.call(this);
    };
    Object.assign(window, { heard });
  });
  const heard = () =>
    page.evaluate(() => (window as unknown as { heard: { times: number } }).heard.times);
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  await hold(page, "12 ZEC, sell if it drops 10%, into USDT");
  // Once when it is armed, so that its owner knows the sound.
  await page.clock.runFor(2_000);
  expect(await heard()).toBe(1);
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".outside")).toBeVisible();
  market.price = 880;
  await expect(async () => {
    await page.clock.fastForward(21_000);
    await expect(page.getByRole("button", { name: "Approve the sale" })).toBeVisible({
      timeout: 5_500,
    });
  }).toPass({ timeout: 40_000 });
  await page.clock.runFor(2_000);
  expect(await heard()).toBeGreaterThan(1);
  // Looking away again is up to its owner.
  await page.getByRole("button", { name: "Everyone else" }).click();
  await page.clock.fastForward(6_000);
  await page.waitForTimeout(5_500);
  await expect(page.locator(".outside")).toBeVisible();
});

test("a connection that hangs does not stop the watch", async ({ page }) => {
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  let hang = 0;
  let asked = 0;
  await page.route("**/api/market", async (route) => {
    asked += 1;
    // Never answered, as when a phone leaves its wifi.
    if (hang > 0) hang -= 1;
    else await route.fulfill({ json: market });
  });
  await hold(page, "12 ZEC, sell if it drops 10%, into USDT");
  hang = 1;
  await expect.poll(() => hang, { timeout: 10_000 }).toBe(0);
  const then = asked;
  market.price = 940;
  await expect(page.locator(".chart")).toContainText("940", { timeout: 20_000 });
  expect(asked).toBeGreaterThan(then);
});

test("says when nobody was watching", async ({ page }) => {
  await page.clock.install();
  await hold(page);
  await expect(page.getByText("Nobody watched")).toHaveCount(0);
  await page.clock.fastForward(24 * 3_600_000);
  await expect(
    page.getByText(/Nobody watched on \d+ \w{3}, \d\d:\d\d – \d+ \w{3}, \d\d:\d\d/),
  ).toBeVisible({ timeout: 15_000 });
});

test("the screen stays on until the last step of a plan is sold", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const locks = { asked: 0, held: 0 };
    const request = async () => {
      locks.asked += 1;
      locks.held += 1;
      return { release: async () => void (locks.held -= 1) };
    };
    Object.defineProperty(navigator, "wakeLock", { value: { request } });
    Object.assign(window, { locks });
  });
  const locks = () => page.evaluate(() => (window as unknown as { locks: object }).locks);
  const fall = await ownMarket(page);
  await noir(page);
  await hold(page, "12 ZEC, sell half at -10%, the rest at -20%");
  await page.getByRole("button", { name: "Keep the screen on" }).click();
  await page.getByRole("button", { name: "Everyone else" }).click();
  await page.getByRole("button", { name: "You", exact: true }).click();
  await expect(page.getByRole("button", { name: "Screen stays on" })).toBeVisible();
  await fall(880);
  const [first, second] = [page.locator(".sale").nth(0), page.locator(".sale").nth(1)];
  await expect(first).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  // The second level is still only watched by this page.
  await expect(page.getByText("This page is the watcher")).toBeVisible();
  expect(await locks()).toEqual({ asked: 1, held: 1 });
  await fall(780);
  await expect(second).toHaveAttribute("data-stage", "paying", { timeout: 15_000 });
  await expect(page.getByText("This page is the watcher")).toHaveCount(0);
  expect(await locks()).toEqual({ asked: 1, held: 0 });
});

test("the server never hears the level", async ({ page }) => {
  const sent: string[] = [];
  page.on("request", (request) => sent.push(`${request.url()} ${request.postData() ?? ""}`));
  await hold(page, "2.37 ZEC, sell if it drops 61.25%, into USDT");
  // Arming tells it nothing at all: no amount, no address.
  for (const secret of [ADDRESS, HOME, "2.37", "237000000"])
    expect(sent.filter((line) => line.includes(secret))).toEqual([]);
  await page.getByRole("button", { name: "Sell now" }).click();
  await page.getByRole("button", { name: "Approve the sale" }).click();
  await expect(page.locator(".deposit code")).toHaveText(/^t1/);
  expect(sent.some((line) => line.includes('"ask":"firm"'))).toBe(true);
  expect(sent.filter((line) => line.includes("61.25"))).toEqual([]);
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.getByText("The plan itself stays in this browser")).toBeVisible();
});

test("a wallet that knows the page needs one yes, and locked one password before it", async ({
  page,
}) => {
  await noir(page, { known: true, shielded: 50 });
  await hold(page, "2 ZEC, sell half at -60%, the rest at -70%, into USDT");
  await changePurse(page, { locked: true });
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.locator(".sale")).toContainText("On its way");
  expect(await noirWindows(page)).toEqual(["password", "pay"]);
});

test("fills in both addresses from NoirWallet", async ({ page }) => {
  await noir(page, { dollars: ADDRESS });
  await trustStandIn(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await page.getByRole("button", { name: "ZEC address from NoirWallet" }).click();
  await expect(page.getByLabel("If the swap fails, ZEC comes back to")).toHaveValue(HOME);
  await page.getByRole("button", { name: "BNB address from NoirWallet" }).click();
  await expect(page.getByLabel("Dollars go to")).toHaveValue(ADDRESS);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.locator(".state")).toContainText("Watching");
});

test("says before arming that the wallet's fee is missing, and never tells the server", async ({
  page,
}) => {
  const asked: string[] = [];
  page.on("request", (request) => asked.push(request.url() + (request.postData() ?? "")));
  await noir(page, { known: true, shielded: 12 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByLabel("If the swap fails, ZEC comes back to")).toHaveValue(HOME);
  await expect(page.getByText("NoirWallet can send 11.9998 ZEC after its fee")).toBeVisible();
  await page.getByRole("button", { name: "Use 11.9998 ZEC" }).click();
  await expect(page.getByLabel("Your plan")).toHaveValue(/^Keep 11\.9998 ZEC, sell if/);
  await expect(page.getByText("NoirWallet can send")).toHaveCount(0);
  expect(await noirWindows(page)).toEqual([]);
  expect(asked.filter((line) => line.includes("11.99") || line.includes(HOME))).toEqual([]);
});

test("all my ZEC is a number that NoirWallet knows", async ({ page }) => {
  await noir(page, { shielded: 7.5 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill("Keep all my ZEC, sell if it drops 15%");
  await page.getByRole("button", { name: "All that NoirWallet holds" }).click();
  await expect(page.getByLabel("Your plan")).toHaveValue("Keep 7.4998 ZEC, sell if it drops 15%");
  await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeEnabled();
});

test("keeps what is typed while the wallet's window is open", async ({ page }) => {
  await noir(page, { shielded: 7.5 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const field = page.getByLabel("Your plan");
  await expect(field).toHaveValue(/into USDT$/);
  await field.fill("Keep all my ZEC, sell if it drops 15%");
  await page.evaluate(() => {
    const inside = window as unknown as {
      noirwallet: { zcash: { request: (a: { method: string }) => Promise<unknown> } };
      sayYes: () => void;
    };
    const { zcash } = inside.noirwallet;
    const known = zcash.request;
    const yes = new Promise<void>((resolve) => (inside.sayYes = resolve));
    zcash.request = async (args) => {
      if (args.method === "zcash_requestAccounts") await yes;
      return known(args);
    };
  });
  await page.getByRole("button", { name: "All that NoirWallet holds" }).click();
  await field.fill("Keep all my ZEC, sell if it drops 20%");
  await page.evaluate(() => (window as unknown as { sayYes: () => void }).sayYes());
  await expect(field).toHaveValue("Keep 7.4998 ZEC, sell if it drops 20%");
});

test("sells what is there when the wallet holds less than the plan", async ({ page }) => {
  await noir(page, { known: true, shielded: 2.5 });
  await hold(page);
  await changePurse(page, { shielded: 1.5 });
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "does not hold enough" })).toBeVisible();
  // Pressed twice in a hurry it is still one sale, and nothing to be alarmed about.
  await page.evaluate(() => {
    const alarms: string[] = [];
    Object.assign(window, { alarms });
    new MutationObserver(() => {
      const now = document.querySelector("[role=alert]")?.textContent;
      if (now) alarms.push(now);
    }).observe(document.body, { childList: true, subtree: true, characterData: true });
  });
  await page.getByRole("button", { name: "Sell 1.4998 ZEC" }).dblclick();
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  await expect(page.locator(".sale")).toContainText("1.4998 ZEC");
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  expect(pays.map((call) => (call.params![0] as { amount: string }).amount)).toEqual([
    "2",
    "1.4998",
  ]);
  const alarms = await page.evaluate(() => (window as unknown as { alarms: string[] }).alarms);
  expect(alarms.filter((text) => text.includes("did not work"))).toEqual([]);
});

test("ZEC that came back is sold from where it lies, less the fees, or shielded", async ({
  page,
}) => {
  let refund = true;
  await page.route("**/api/swap", async (route) => {
    const body = route.request().postDataJSON() as { ask: string };
    if (body.ask !== "status" || !refund) return route.fallback();
    await route.fulfill({ json: { state: "refunded", amountOut: null, tx: null } });
  });
  await noir(page, { known: true, shielded: 2.1 });
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByRole("button", { name: "Sell again" })).toBeVisible({ timeout: 30_000 });
  await expect(page.getByRole("button", { name: "Shield it again" })).toBeVisible();
  // NEAR takes its fee and pays the transparent address.
  await changePurse(page, { transparent: 1.99968 });
  refund = false;
  await page.getByRole("button", { name: "Sell again" }).click();
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  expect(pays).toHaveLength(2);
  expect(pays[1].params).toMatchObject([{ amount: "1.9989", fundingSource: "transparent" }]);
});

test("shields ZEC that came back", async ({ page }) => {
  await page.route("**/api/swap", async (route) => {
    const body = route.request().postDataJSON() as { ask: string };
    if (body.ask !== "status") return route.fallback();
    await route.fulfill({ json: { state: "refunded", amountOut: null, tx: null } });
  });
  await noir(page, { known: true });
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await page.getByRole("button", { name: "Shield it again" }).click({ timeout: 30_000 });
  await expect(page.getByText("NoirWallet is shielding it.")).toBeVisible();
  expect(await noirWindows(page)).toEqual(["pay", "shield"]);
});

test("asks to be left running, until the browser lets it notify", async ({ page }) => {
  await page.addInitScript(() => {
    const note = { permission: "default", requestPermission: async () => "default" };
    Object.defineProperty(window, "Notification", { value: note });
  });
  await hold(page);
  await expect(page.getByText("An idle tab may be turned off")).toBeVisible();
  await page.evaluate(() => {
    Object.assign(Notification, { requestPermission: async () => "granted" });
  });
  await page.getByRole("button", { name: "Allow notifications" }).click();
  await expect(page.getByText("An idle tab may be turned off")).toHaveCount(0);
});

test("stops asking for it once notifications are allowed elsewhere", async ({ page }) => {
  // Arming asks the browser too, and the answer comes after the hint has appeared.
  await page.addInitScript(() => {
    const note = { permission: "default", requestPermission: async () => "default" };
    Object.defineProperty(window, "Notification", { value: note });
    const status = new EventTarget();
    const query = async () => status;
    Object.defineProperty(navigator, "permissions", { value: { query } });
    Object.assign(window, {
      allow: () => {
        note.permission = "granted";
        status.dispatchEvent(new Event("change"));
      },
    });
  });
  await hold(page);
  await expect(page.getByText("An idle tab may be turned off")).toBeVisible();
  await page.evaluate(() => (window as unknown as { allow: () => void }).allow());
  await expect(page.getByText("An idle tab may be turned off")).toHaveCount(0);
});

/** The wallet shows its window, and nobody answers it. */
const noAnswer = (page: Page) =>
  page.evaluate(() => {
    const { zcash } = (
      window as unknown as { noirwallet: { zcash: { request: (a: object) => unknown } } }
    ).noirwallet;
    const known = zcash.request;
    zcash.request = (args) => {
      const answer = known(args);
      const sends = (args as { method: string }).method === "zcash_sendTransaction";
      return sends ? new Promise(() => {}) : answer;
    };
  });

test("rings until its owner comes, also when the wallet has opened by itself", async ({ page }) => {
  await page.clock.install();
  await page.addInitScript(() => {
    const heard = { times: 0 };
    const known = AudioContext.prototype.close;
    AudioContext.prototype.close = function () {
      heard.times += 1;
      return known.call(this);
    };
    Object.assign(window, { heard });
  });
  const heard = () =>
    page.evaluate(() => (window as unknown as { heard: { times: number } }).heard.times);
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  await noir(page, { known: true });
  await hold(page, "12 ZEC, sell if it drops 10%, into USDT");
  await noAnswer(page);
  // Armed a while ago, and nobody has been here since.
  await page.clock.fastForward(90_000);
  market.price = 880;
  await expect(page.locator(".state")).toContainText("Past the level", { timeout: 15_000 });
  await page.clock.fastForward(25_000);
  await expect(page.locator(".sale")).toHaveCount(1, { timeout: 15_000 });
  await page.clock.runFor(100);
  await expect.poll(() => noirWindows(page), { timeout: 15_000 }).toContain("pay");
  await page.clock.runFor(2_000);
  const before = await heard();
  await page.clock.runFor(65_000);
  expect(await heard()).toBeGreaterThanOrEqual(before + 3);
  // A touch says that somebody is there.
  await page.locator(".chart").click();
  await page.clock.runFor(2_000);
  const touched = await heard();
  await page.clock.runFor(65_000);
  expect(await heard()).toBe(touched);
});

/** Lets a test say whether anybody can see the tab. */
async function lookable(page: Page) {
  await page.addInitScript(() => {
    const seen = { state: "visible" };
    Object.defineProperty(document, "visibilityState", { get: () => seen.state });
    Object.assign(window, { seen });
  });
  return (state: "visible" | "hidden") =>
    page.evaluate((next) => {
      (window as unknown as { seen: { state: string } }).seen.state = next;
      document.dispatchEvent(new Event("visibilitychange"));
    }, state);
}

test("a no in the wallet holds after a reload too", async ({ page }) => {
  await noir(page, { known: true, shielded: 100 });
  await page.addInitScript(() => {
    const { zcash } = (
      window as unknown as { noirwallet: { zcash: { request: (a: object) => unknown } } }
    ).noirwallet;
    const known = zcash.request;
    zcash.request = (args) => {
      const sends = (args as { method: string }).method === "zcash_sendTransaction";
      return sends
        ? Promise.reject(new Error(`user rejected ${String(known(args))}`))
        : known(args);
    };
  });
  await hold(page);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "sent nothing" })).toBeVisible();
  await page.reload();
  await expect(page.getByRole("button", { name: "Sell with NoirWallet" })).toBeEnabled();
  await page.waitForTimeout(1_500);
  expect(await noirWindows(page)).toEqual([]);
});

test("opens the wallet when its owner comes back to the tab", async ({ page }) => {
  await noir(page, { known: true });
  const show = await lookable(page);
  await hold(page);
  await show("hidden");
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByRole("button", { name: "Sell with NoirWallet" })).toBeEnabled();
  await page.waitForTimeout(1_000);
  expect(await noirWindows(page)).toEqual([]);
  await show("visible");
  await expect.poll(() => noirWindows(page)).toEqual(["pay"]);
  await expect(page.locator(".sale")).toContainText("On its way");
});

test("never pays one sale's address with the amount of another", async ({ page }) => {
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.clock.install();
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  const show = await lookable(page);
  await noir(page, { known: true });
  await hold(page, "12 ZEC, sell 25% at -10%, the rest at -20%");
  // Nobody looks, so no wallet opens by itself.
  await show("hidden");
  market.price = 780;
  await expect(page.locator(".state")).toContainText("Past the level", { timeout: 15_000 });
  await page.clock.fastForward(25_000);
  await expect(page.locator(".sale")).toHaveCount(2, { timeout: 15_000 });
  // Another window learns that the first one is paid, a moment before this one is clicked.
  await page.evaluate(() => {
    const record = JSON.parse(localStorage.getItem("ripcord.local")!);
    const paid = { address: "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1", at: Date.now(), seen: true };
    Object.assign(record.sales[0], { stage: "paying", paid: { ...paid, tx: null } });
    localStorage.setItem("ripcord.local", JSON.stringify(record));
    const button = [...document.querySelectorAll("button")].find(
      (one) => one.textContent === "Sell with NoirWallet",
    );
    button!.click();
  });
  await page.waitForTimeout(3_000);
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  const amounts = pays.map((call) => (call.params![0] as { amount: string }).amount);
  expect(amounts).not.toContain("3");
});

test("still shows itself where the browser keeps nothing", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "localStorage", {
      get() {
        throw new DOMException("Access is denied", "SecurityError");
      },
    });
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.getByRole("alert").filter({ hasText: "keeps nothing" })).toBeVisible();
});

test("on a phone nothing covers a figure, and the question comes before the advice", async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 780 });
  await page.clock.install();
  const market = { at: 0, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  await hold(page, "12 ZEC, sell half at -10%, the rest at -20%");
  market.price = 890;
  await expect(page.locator(".state")).toContainText("Past the level", { timeout: 15_000 });
  await page.clock.fastForward(25_000);
  const approve = page.getByRole("button", { name: "Approve the sale" });
  await expect(approve).toBeVisible({ timeout: 15_000 });
  await expect(page.getByText("This page is the watcher")).toHaveCount(0);
  // Later the price stands at the right end, next to the money.
  await page.clock.fastForward(200_000);
  await expect
    .poll(() => page.locator(".now-dot").evaluate((dot) => Number(dot.getAttribute("cx"))), {
      timeout: 15_000,
    })
    .toBeGreaterThan(200);
  const box = async (selector: string) => (await page.locator(selector).first().boundingBox())!;
  const [price, money] = [await box(".now-price"), await box(".level-money")];
  expect(price.x + price.width).toBeLessThanOrEqual(money.x);
  for (const text of await page.locator(".level-text").all()) {
    const { x, width } = (await text.boundingBox())!;
    expect(x + width).toBeLessThanOrEqual(390);
  }
});
