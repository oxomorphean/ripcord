import { expect, test, type Page } from "@playwright/test";

const EXAMPLE = "Keep 12 ZEC, sell if it drops 15%, into USDT";

async function ready(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(String(error)));
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(EXAMPLE);
  await expect(page.getByText(/touched 4×/)).toBeVisible();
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
  await expect(page.getByRole("slider", { name: "at the target" })).toBeVisible();
  expect(errors).toEqual([]);
});

test("says what is missing instead of guessing", async ({ page }) => {
  await ready(page);
  const field = page.getByLabel("Your plan");
  const arm = page.getByRole("button", { name: "Arm in practice" });
  await field.fill("sell if it drops 15%");
  await expect(page.getByText("How much ZEC?")).toBeVisible();
  await expect(arm).toBeDisabled();
  await field.fill("12 ZEC");
  await expect(page.getByText("At what price?")).toBeVisible();
  await field.fill("12 ZEC, stop 99000");
  await expect(arm).toBeDisabled();
});

test("other people see neither the words nor the level", async ({ page }) => {
  await ready(page);
  const line = page.locator(".price-line").first();
  await page.getByRole("button", { name: "Everyone else" }).click();
  await expect(page.locator(".redacted")).toBeVisible();
  await expect(page.locator(".plan-layer").first()).toHaveCSS("opacity", "0");
  await expect(page.getByText("The swap itself is public on NEAR")).toBeVisible();
  const drawn = await line.getAttribute("d");
  await page.getByRole("button", { name: "You", exact: true }).click();
  await page.getByLabel("Your plan").fill("40 ZEC, stop 300, take profit 1900");
  await page.getByRole("button", { name: "Everyone else" }).click();
  // The same scale whatever the plan says, up to a live price that may have ticked.
  const start = (path: string | null) => Number(path?.split(/[ML ]/)[2]);
  expect(Math.abs(start(await line.getAttribute("d")) - start(drawn))).toBeLessThan(4);
});

test("plays a real crash minute by minute", async ({ page }) => {
  await ready(page);
  await page.getByRole("button", { name: "Past crashes" }).click();
  await page.getByRole("button", { name: /5 Jun/ }).click();
  await expect(page.locator(".rehearsal[data-done]")).toBeVisible();
  await expect(page.getByText(/387.53 after 5 h 6 min/)).toBeVisible();
  await expect(page.getByText(/^\+\d+ USDT$/)).toBeVisible();
  await page.getByRole("button", { name: "Another day" }).click();
  await page.getByRole("button", { name: /22 Aug/ }).click();
  await expect(page.getByText("The stop never fired")).toBeVisible();
});

test("a practice plan sells, pays out and survives a reload", async ({ page }) => {
  const errors = await ready(page);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.locator(".state")).toContainText("Watching");
  await expect(page.locator(".state")).toContainText("Practice");
  await page.reload();
  await expect(page.locator(".state")).toContainText("Watching");
  await page.getByRole("button", { name: "Drop the price" }).click();
  await expect(page.getByText("Made-up price")).toBeVisible();
  await expect(page.getByText(/Past the level/)).toBeVisible({ timeout: 15_000 });
  await expect(page.locator(".sale")).toBeVisible({ timeout: 30_000 });
  await expect(page.locator(".state")).toContainText("Finished", { timeout: 30_000 });
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed");
  // Nothing exists on a chain, so nothing may look as if it did.
  await expect(page.getByRole("link", { name: "See on BscScan" })).toHaveCount(0);
  await page.getByRole("button", { name: "New plan" }).click();
  await expect(page.getByRole("button", { name: "Arm in practice" })).toBeVisible();
  expect(errors).toEqual([]);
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
