import { expect, test, type Page } from "@playwright/test";
import { ADDRESS, HOME, noir, noirCalls } from "./noir";

async function passkeys(page: Page) {
  const devtools = await page.context().newCDPSession(page);
  await devtools.send("WebAuthn.enable");
  await devtools.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
}
async function openArm(page: Page, sentence: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill(sentence);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
}

test("the watcher needs the whole amount, also when the plan sells a part", async ({ page }) => {
  await noir(page, { known: true, shielded: 8 });
  await openArm(page, "12 ZEC, sell half at -10%");
  const short = page.getByText("NoirWallet can send 7.9998 ZEC after its fee. This plan needs 12.");
  await expect(short).toBeVisible();
  // From the wallet, only the half that is sold has to be there.
  await page.getByRole("radio", { name: "I approve it" }).check();
  await expect(short).toHaveCount(0);
});

test("one signature arms a live plan, and stopping sends the ZEC home", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await passkeys(page);
  await noir(page);
  await openArm(page, "2 ZEC, sell if it drops 60%, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByRole("button", { name: "ZEC address from NoirWallet" }).click();
  await expect(page.getByLabel("ZEC comes back to")).toHaveValue(HOME);
  await expect(page.getByText("sell up to 2 ZEC for USDT")).toBeVisible();
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByText("Create an agent that can swap")).toBeVisible();
  const sign = page.getByRole("button", { name: "Sign with passkey" });
  await expect(sign).toBeDisabled();
  await page.getByRole("checkbox").check();
  await sign.click();

  await expect(page.locator(".state")).toContainText("Waiting for your ZEC", { timeout: 20_000 });
  await expect(page.locator(".state")).toContainText("Live");
  await page.getByRole("button", { name: "Pay with NoirWallet" }).click();
  const calls = await noirCalls(page);
  expect(calls.at(-1)).toMatchObject({
    method: "zcash_sendTransaction",
    params: [{ amount: "2", fundingSource: "shielded" }],
  });
  await expect(page.locator(".state")).toContainText("Watching", { timeout: 25_000 });
  await expect(page.getByRole("button", { name: "Drop the price" })).toHaveCount(0);

  // A plan that cannot be reached for a moment comes back by itself.
  let missed = 0;
  await page.route("**/api/plans/*", (route) => {
    missed += 1;
    return route.fulfill({ status: 503, json: { error: "other" } });
  });
  await page.reload();
  await expect.poll(() => missed).toBeGreaterThan(0);
  await page.unroute("**/api/plans/*");
  await expect(page.locator(".state")).toContainText("Watching", { timeout: 10_000 });
  errors.length = 0;
  await page.getByRole("button", { name: "Stop and return ZEC" }).click();
  await expect(page.locator(".state")).toContainText("Stopped", { timeout: 25_000 });
  expect(errors).toEqual([]);
});

test("a no to the second window does not wipe out the first payment", async ({ page }) => {
  await passkeys(page);
  await noir(page, { known: true });
  // The first answer leaves open whether anything was sent. Every later window gets a no.
  await page.addInitScript(() => {
    const { zcash } = (
      window as unknown as {
        noirwallet: { zcash: { request(call: { method: string }): Promise<unknown> } };
      }
    ).noirwallet;
    const real = zcash.request;
    zcash.request = async (call) => {
      if (call.method !== "zcash_sendTransaction") return real(call);
      const again = sessionStorage.getItem("asked");
      sessionStorage.setItem("asked", "yes");
      throw new Error(again ? "User rejected the request." : "Transaction timed out.");
    };
  });
  // No ZEC comes, as for the minutes that a payment takes.
  let waiting = "";
  await page.route(/\/api\/plans\/[^/]+$/, async (route) => {
    if (waiting) return route.fulfill({ contentType: "application/json", body: waiting });
    const response = await route.fetch();
    const body = await response.text();
    if (body.includes('"life":"funding"')) waiting = body;
    return route.fulfill({ response, body });
  });
  await openArm(page, "2 ZEC, sell if it drops 60%, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await expect(page.getByLabel("ZEC comes back to")).toHaveValue(HOME);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign with passkey" }).click();
  const pay = page.getByRole("button", { name: "Pay with NoirWallet" });
  await expect(pay).toBeVisible({ timeout: 20_000 });
  await pay.click();
  const warning = page.getByText("Your wallet was already asked to pay.");
  for (const again of [true, false]) {
    await expect(warning).toBeVisible();
    await page.reload();
    await expect(warning).toBeVisible();
    if (!again) break;
    await pay.click();
    // Back from "on its way": the answer has come.
    await expect(pay).toBeVisible();
  }
});

test("a small payment first, then the rest at an address of its own", async ({ page }) => {
  await passkeys(page);
  await openArm(page, "3 ZEC, sell if it drops 60%, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("ZEC comes back to").fill(HOME);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign with passkey" }).click();
  await expect(page.getByText("Send your ZEC here")).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText("Send the rest here")).toBeVisible({ timeout: 25_000 });
  await expect(page.getByText("0.01 of 3 ZEC arrived")).toBeVisible();
  await expect(page.getByText("2.99 ZEC, from a shielded balance")).toBeVisible();
  await expect(page.getByText("Send the rest here")).toHaveCount(0, { timeout: 30_000 });
  await expect(page.locator(".state")).toContainText("Watching");
  await page.getByRole("button", { name: "Stop and return ZEC" }).click();
  await expect(page.getByText(/^3\.03 ZEC went back to t1/)).toBeVisible({ timeout: 40_000 });
  await expect(page.locator(".state")).toContainText("Stopped");
});

test("refuses addresses that would lose the money", async ({ page }) => {
  await passkeys(page);
  await openArm(page, "2 ZEC, sell if it drops 60%, into USDT");
  const to = page.getByLabel("Dollars go to");
  const home = page.getByLabel("ZEC comes back to");
  const sign = page.getByRole("button", { name: "Continue" });
  await home.fill(HOME);
  await to.fill(ADDRESS.replace("8894E", "8894e"));
  await sign.click();
  await expect(page.locator(".arm .error")).toHaveText("One character in that address is wrong.");
  await to.fill("0x55d398326f99059fF775485246999027B3197955");
  await sign.click();
  await expect(page.locator(".arm .error")).toContainText("token's own contract");
  await to.fill(ADDRESS);
  await home.fill(`${HOME.slice(0, -1)}2`);
  await sign.click();
  await expect(page.locator(".arm .error")).toContainText("not a Zcash mainnet address");
});

test("nothing is armed when the passkey prompt is refused", async ({ page }) => {
  await page.addInitScript(() => {
    navigator.credentials.create = () => Promise.reject(new DOMException("no", "NotAllowedError"));
  });
  await openArm(page, "2 ZEC, sell if it drops 60%, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("ZEC comes back to").fill(HOME);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".arm .error")).toHaveText("Nothing was signed.");
  expect(await page.evaluate(() => localStorage.getItem("ripcord.plan"))).toBeNull();
});

test("sells on its own once asked, and pays the dollars out", async ({ page }) => {
  await passkeys(page);
  await openArm(page, "4 ZEC, sell if it drops 60%, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("ZEC comes back to").fill(HOME);
  await page.getByRole("button", { name: "Continue" }).click();
  await page.getByRole("checkbox").check();
  await page.getByRole("button", { name: "Sign with passkey" }).click();
  await expect(page.locator(".state")).toContainText("Watching", { timeout: 30_000 });
  await page.getByRole("button", { name: "Sell now" }).click();
  // Nobody approves anything from here on.
  await expect(page.locator('.sale[data-stage="landed"]')).toBeVisible({ timeout: 40_000 });
  await expect(page.locator(".sale")).toContainText("USDT");
});

test("a private link opens its plan, also where a practice plan was left behind", async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByRole("button", { name: "Arm in practice" }).click();
  await expect(page.locator(".state")).toContainText("Practice");
  const asked: string[] = [];
  page.on("request", (request) => asked.push(new URL(request.url()).pathname));
  await page.goto("about:blank");
  await page.goto(`/#plan=${"p".repeat(16)}.${"t".repeat(43)}`);
  await expect.poll(() => asked).toContain(`/api/plans/${"p".repeat(16)}`);
});
