import { expect, test, type Page } from "@playwright/test";
import { ADDRESS, HOME, noir, noirCalls } from "./noir";

async function hold(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill("2 ZEC, stop 400, into USDT");
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.getByText("Nothing leaves your wallet now")).toBeVisible();
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("If the swap fails, ZEC comes back to").fill(HOME);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
  await expect(page.locator(".state")).toContainText("Watching");
  await expect(page.locator(".state")).toContainText("In your wallet");
}

test("NoirWallet opens with the sale filled in, and the dollars land", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await noir(page);
  await hold(page);
  expect(await noirCalls(page)).toEqual([]);
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.locator(".sale")).toContainText("On its way");
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  expect(pays).toHaveLength(1);
  expect(pays[0].params).toEqual([
    { to: expect.stringMatching(/^t1/), amount: "2", fundingSource: "shielded" },
  ]);
  await expect(page.locator(".sale")).toHaveAttribute("data-stage", "landed", { timeout: 45_000 });
  await expect(page.getByRole("link", { name: "See on BscScan" })).toBeVisible();
  await expect(page).toHaveTitle(/^Sold .* USDT/);
  expect(errors).toEqual([]);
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
  await page.getByRole("button", { name: "I have sent it" }).click();
  await expect(page.locator(".sale")).toContainText("On its way");
  await expect(page.locator(".deposit")).toHaveCount(0);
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
  await expect(page.locator(".state")).toContainText("Finished");
});

test("a lost connection after paying never pays twice", async ({ page }) => {
  await noir(page);
  await hold(page);
  let refused = 0;
  await page.route("**/paid", (route) =>
    refused++ < 1 ? route.abort("connectionreset") : route.continue(),
  );
  await page.getByRole("button", { name: "Sell now" }).click();
  await expect(page.getByText("Your wallet has sent the ZEC")).toBeVisible();
  await expect(page.getByRole("button", { name: "Sell with NoirWallet" })).toHaveCount(0);
  await expect(page.locator(".sale")).toContainText("On its way", { timeout: 12_000 });
  const pays = (await noirCalls(page)).filter((call) => call.method === "zcash_sendTransaction");
  expect(pays).toHaveLength(1);
});
