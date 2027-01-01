import { expect, test, type Page } from "@playwright/test";

const EXAMPLE = "Keep 12 ZEC, sell if it drops 15%, into USDT";

async function ready(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  await expect(page.getByText(/^hit \d+×/)).toBeVisible();
  return errors;
}

test("types its own example, then hands the field over", async ({ page }) => {
  await page.goto("/");
  const field = page.getByLabel("Your plan");
  await expect(field).toHaveValue(/^Keep 12/);
  await expect(field).toHaveValue(EXAMPLE);
  await expect(page.getByRole("slider")).toHaveCount(1);
  await field.fill("5 ZEC, stop at 700");
  await expect(page.getByRole("slider")).toHaveAttribute("aria-valuenow", "700");
  await expect(field).toHaveValue("5 ZEC, stop at 700");
});

test("shows by itself, once, what everyone else sees", async ({ page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE, { timeout: 15_000 });
  await expect(page.locator(".redacted i")).toHaveCount(6);
  await expect(page.getByText("What everyone else sees")).toBeVisible();
  // How often the level was hit would give it away.
  await expect(page.locator(".facts")).toBeHidden();
  await expect(page.locator(".redacted i")).toHaveCount(0);
  await expect(page.locator(".facts")).toBeVisible();
  await expect(page.getByText("only you know")).toBeVisible();
  // Not for somebody who has begun to do something.
  await page.reload();
  await page.getByRole("button", { name: "In steps" }).click();
  await page.waitForTimeout(1_500);
  await expect(page.locator(".redacted i")).toHaveCount(0);
});

test("the picture and the words move each other", async ({ page }) => {
  const errors = await ready(page);
  const slider = page.getByRole("slider");
  await slider.focus();
  await page.keyboard.press("ArrowDown");
  await expect(page.getByLabel("Your plan")).toHaveValue(/drops 16%/);

  const box = (await page.locator(".chart").boundingBox())!;
  const handle = (await page.locator(".handle circle").boundingBox())!;
  await page.mouse.move(handle.x + 11, handle.y + 11);
  await page.mouse.down();
  await page.mouse.move(handle.x + 11, box.y + box.height * 0.7, { steps: 6 });
  await page.mouse.up();
  const words = await page.getByLabel("Your plan").inputValue();
  expect(Number(/drops ([\d.]+)%/.exec(words)?.[1])).toBeGreaterThan(20);

  await page.getByRole("button", { name: "In steps" }).click();
  await expect(slider).toHaveCount(2);
  await page.getByRole("button", { name: "Stop and target" }).click();
  await expect(page.getByRole("slider", { name: "Target" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("the field is exactly as tall as its words", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const field = page.getByLabel("Your plan");
  await expect(field).toHaveValue(/into USDT$/);
  const long = "12 ZEC, sell half at -10%, the rest at -20%, ".repeat(4);
  for (const text of ["2 ZEC", long, `2 ZEC, stop 90, to 0x${"8894E0a0c9".repeat(4)}`, ""])
    for (const width of [340, 390, 768, 1280]) {
      await page.setViewportSize({ width, height: 800 });
      await field.fill(text);
      const measure = () =>
        field.evaluate((node: HTMLTextAreaElement) => {
          const [ink] = node.parentElement!.getElementsByClassName("sentence-ink");
          const { offsetHeight, scrollHeight } = node;
          const { scrollWidth } = document.documentElement;
          // A pixel is lost to rounding.
          const near = Math.abs(scrollHeight - (ink as HTMLElement).offsetHeight) <= 1;
          return { near, over: offsetHeight - (ink as HTMLElement).offsetHeight, scrollWidth };
        });
      // Taller, it would lie over the buttons. Shorter, the caret would leave the words. The letters
      // take their new size a frame after the window does.
      await expect
        .poll(measure, `${text.length} letters at ${width}`)
        .toEqual({ near: true, over: 0, scrollWidth: width });
    }
});

test("says what is missing instead of guessing", async ({ page }) => {
  await ready(page);
  const field = page.getByLabel("Your plan");
  const arm = page.getByRole("button", { name: "Arm in practice" });
  await field.fill("sell if it drops 15%");
  await expect(page.getByText("How much ZEC?")).toBeVisible();
  await expect(arm).toBeDisabled();
  await field.fill("12 ZEC");
  await expect(page.getByText("At what price, in dollars?")).toBeVisible();
  await field.fill("12 ZEC, stop 99000");
  await expect(arm).toBeDisabled();
});

test("an answer cut short does not take the price away", async ({ page }) => {
  await page.clock.install();
  await ready(page);
  let cut = 0;
  await page.route("**/api/market", (route) => {
    cut += 1;
    return route.fulfill({ status: 200, contentType: "application/json", body: '{"at":' });
  });
  await page.clock.runFor(6_000);
  await expect.poll(() => cut).toBeGreaterThan(0);
  await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeEnabled();
});

test("says before arming what the route will not take", async ({ page }) => {
  await ready(page);
  const field = page.getByLabel("Your plan");
  const arm = page.getByRole("button", { name: "Arm", exact: true });
  await field.fill("1500 ZEC, sell if it drops 60%");
  await expect(page.getByText("No room for 1,500 ZEC in one sale")).toBeVisible();
  await expect(arm).toBeDisabled();
  await field.fill("1500 ZEC, sell half at -40%, the rest at -60%");
  await expect(arm).toBeEnabled();
  await expect(page.locator(".facts")).toContainText("about 8 min");
});

test("other people see neither the words nor the level", async ({ page }) => {
  // One fixed price, so that any movement of the chart can only come from the plan.
  const at = Date.now();
  const market = { at, price: 1000, sources: ["a", "b"], live: false, sealed: false };
  await page.route("**/api/market", (route) => route.fulfill({ json: market }));
  await page.route("**/api/recent", (route) => route.abort());
  await ready(page);
  const line = page.locator(".price-line").first();
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".redacted")).toBeVisible();
  await expect(page.locator(".plan-layer").first()).toHaveCSS("opacity", "0");
  await expect(page.getByText("The swap itself is public on NEAR")).toBeVisible();
  // Nor can the keyboard reach what is blacked out.
  for (let i = 0; i < 12; i += 1) {
    await page.keyboard.press("Tab");
    const on = page.locator(":focus").and(page.locator(".top *, .plan-layer *"));
    await expect(on).toHaveCount(0);
  }
  const drawn = await line.getAttribute("d");
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByLabel("Your plan").fill("40 ZEC, stop 300, take profit 1900");
  await page.getByRole("button", { name: "Everyone else" }).click();
  // The same picture whatever the plan says: a scale that moved would give the level away.
  expect(await line.getAttribute("d")).toBe(drawn);
  for (const own of [".now-worth", ".chart >> text=until"])
    await expect(page.locator(own)).toBeHidden();
  await expect(page.getByText("40 ZEC leaves the shielded pool for a one-time")).toBeVisible();
  // Steps are sold one by one, and the chains show each of them.
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByLabel("Your plan").fill("12 ZEC, sell half at -10%, 25% at -20%");
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.getByText("9 ZEC leaves the shielded pool in 2 payments")).toBeVisible();
});

test("other people cannot tell that a plan is armed", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.locator(".chart")).toContainText("armed");
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".chart")).not.toContainText("armed");
  await expect(page.getByText("Nothing yet.")).toBeVisible();
});

test("plays a real crash minute by minute", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Past crashes" }).click();
  await expect(page.locator('.day-shape path[d^="M"]')).toHaveCount(4);
  // What the plan would have made of each day is there before any of them is played.
  await expect(page.getByRole("button", { name: /5 Jun.*\+\d+ USDT/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /22 Aug.*not sold/ })).toBeVisible();
  await page.getByRole("button", { name: /5 Jun/ }).click();
  await expect(page.locator(".rehearsal[data-done]")).toBeVisible();
  // The level broke after 5 h 6 min. The sale lands as many minutes later as the route says.
  const hint = page.getByText(/sold \d+ min after the level broke/);
  const minutes = Number(/sold (\d+)/.exec(await hint.innerText())![1]);
  expect(minutes).toBeGreaterThan(0);
  await expect(page.getByText(`after 5 h ${6 + minutes} min`)).toBeVisible();
  await expect(page.locator(".facts").getByText(/^\+\d+ USDT$/)).toBeVisible();
  await expect(page.locator(".gap-gain")).toHaveText(/^\+\d+ USDT$/);
  await page.getByRole("button", { name: "Another day" }).click();
  await page.getByRole("button", { name: /22 Aug/ }).click();
  await expect(page.getByText("The stop never fired")).toBeVisible();
});

test("says so when a day cannot be loaded, and plays it once it can", async ({ page }) => {
  await ready(page);
  await page.route("**/days/*", (route) => route.abort());
  await page.getByRole("button", { name: "Past crashes" }).click();
  await page.getByRole("button", { name: /5 Jun/ }).click();
  await expect(page.locator(".days .error")).toBeVisible();
  await page.unroute("**/days/*");
  await page.getByRole("button", { name: /5 Jun/ }).click();
  await expect(page.locator(".rehearsal[data-done]")).toBeVisible();
});

test("a phone does not leave out the one minute that counts", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await ready(page);
  await page.getByRole("button", { name: "Past crashes" }).click();
  await page.getByRole("button", { name: /5 Feb/ }).click();
  await expect(page.getByText("Under the stop too briefly")).toBeVisible();
  const line = (await page.locator(".rehearsal .price-line").boundingBox())!;
  const level = Number(await page.locator(".rehearsal .level-line").getAttribute("y1"));
  const top = (await page.locator(".rehearsal svg").boundingBox())!.y;
  expect(line.y + line.height - top).toBeGreaterThan(level);
});

test("plays a day also when the first frame is older than the click", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  // What a busy device does: the frame that is drawn next was begun before the click was handled.
  await page.addInitScript(() => {
    const clock = performance.now.bind(performance);
    performance.now = () => clock() + 200;
  });
  await page.goto("/");
  await page.getByRole("button", { name: "Past crashes" }).click();
  await page.getByRole("button", { name: /5 Jun/ }).click();
  await expect(page.locator(".rehearsal[data-done]")).toBeVisible({ timeout: 15_000 });
  expect(errors).toEqual([]);
});

test("a practice plan sells, pays out and survives a reload", async ({ page }) => {
  const errors = await ready(page);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.locator(".state")).toContainText("Watching");
  await expect(page.locator(".state")).toContainText("Practice");
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  await page.reload();
  await expect(page.locator(".state")).toContainText("Watching");
  // The owner's own words come back with the plan.
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  // Everyone else sees bars for it, and not an empty page.
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".redacted i")).toHaveCount(6);
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByRole("button", { name: "Drop the price" }).click();
  await expect(page.getByText("Made-up price")).toBeVisible();
  await expect(page.getByText(/Past the level/)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".sale")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".state")).toContainText("Finished", { timeout: 30_000 });
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed");
  // Nothing exists on a chain, so nothing may look as if it did.
  await expect(page.getByRole("link", { name: "See on BscScan" })).toHaveCount(0);
  await page.getByRole("button", { name: "New plan" }).click();
  // And the next one starts from a whole sentence, not from where the reload cut the example.
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  await expect(page.getByRole("button", { name: "Arm in practice" })).toBeEnabled();
  expect(errors).toEqual([]);
});

test("says so when the price stops coming", async ({ page }) => {
  await page.clock.install();
  await ready(page);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.locator(".state")).toContainText("price sources");
  await page.route("**/api/market", (route) => route.abort());
  // A few missing prices are not worth an alarm, but nothing vouches for the last one any more.
  await page.clock.fastForward(40_000);
  await expect(page.locator(".state")).not.toContainText("price sources");
  await expect(page.locator(".state")).toContainText("Watching");
  await page.clock.fastForward(12_000);
  await expect(page.locator(".state")).toContainText("Not watching");
  await expect(page.getByText(/^no price for \d+ s/)).toBeVisible();
  await page.unroute("**/api/market");
  await expect(page.locator(".state")).toContainText("price sources", { timeout: 15_000 });
});

test("reads Vietnamese and fits a phone", async ({ browser, baseURL }) => {
  const context = await browser.newContext({
    baseURL,
    locale: "vi-VN",
    viewport: { width: 375, height: 760 },
    reducedMotion: "reduce",
  });
  const page = await context.newPage();
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("lang", "vi");
  await expect(page.getByLabel("Lệnh của bạn")).toHaveValue(/giảm 15% thì bán/);
  await expect(page.getByRole("slider")).toHaveCount(1);
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth);
  expect(wide).toBeLessThanOrEqual(0);
  await page.getByRole("button", { name: "English" }).click();
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  await context.close();
});

for (const [name, answer] of [
  ["the server does not answer", null],
  ["no price can be trusted", { at: 0, price: null, sources: [], live: false, sealed: false }],
] as const)
  test(`says so instead of passing an old price off as today's when ${name}`, async ({ page }) => {
    let down = true;
    await page.route("**/api/market", (route) => {
      if (!down) return route.continue();
      return answer ? route.fulfill({ json: answer }) : route.abort();
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
    await expect(page.getByText("No trusted price right now")).toBeVisible({ timeout: 25_000 });
    await expect(page.locator(".now-price, .now-worth")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeDisabled();
    await expect(page.getByRole("button", { name: "Arm in practice" })).toBeDisabled();
    down = false;
    await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeEnabled({
      timeout: 10_000,
    });
    await expect(page.getByText("No trusted price right now")).toHaveCount(0);
  });

test("says before arming that a step is too small for the route", async ({ page }) => {
  await ready(page);
  const field = page.getByLabel("Your plan");
  await field.fill("0.004 ZEC, sell 10% at -10%, the rest at -20%");
  await expect(page.getByText("0.0004 ZEC is too little for the route")).toBeVisible();
  await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeDisabled();
  await field.fill("0.04 ZEC, sell half at -10%, the rest at -20%");
  await expect(page.getByRole("button", { name: "Arm", exact: true })).toBeEnabled();
});
