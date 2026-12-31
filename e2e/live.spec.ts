import { expect, test, type Page } from "@playwright/test";

const ADDRESS = "0x8894E0a0c962CB723c1976a4421c95949bE2D4E3";
const HOME = "t1VShHAhsQc5RVndQLyM1ZbQXLHKd35GkG1";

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
/** Only the calls NoirWallet documents; anything else fails the test. */
async function noir(page: Page) {
  await page.addInitScript((home) => {
    const calls: unknown[] = [];
    Object.assign(window, {
      noirCalls: calls,
      noirwallet: {
        isNoirWallet: true,
        zcash: {
          request: async ({ method, params }: { method: string; params?: unknown[] }) => {
            calls.push({ method, params });
            if (method === "zcash_requestAccounts") return { shielded: home };
            if (method === "zcash_sendTransaction") return "f".repeat(64);
            throw new Error(method);
          },
        },
      },
    });
  }, HOME);
}
async function openArm(page: Page, sentence: string) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  await expect(page.getByLabel("Your plan")).toHaveValue(/into USDT$/);
  await page.getByLabel("Your plan").fill(sentence);
  await page.getByRole("button", { name: "Arm", exact: true }).click();
}

test("one signature arms a live plan, and stopping sends the ZEC home", async ({ page }) => {
  const errors: string[] = [];
  page.on("console", (message) => message.type() === "error" && errors.push(message.text()));
  await passkeys(page);
  await noir(page);
  await openArm(page, "2 ZEC, stop 400, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByRole("button", { name: "Use NoirWallet" }).click();
  await expect(page.getByLabel("Unsold ZEC returns to")).toHaveValue(HOME);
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
  const calls = await page.evaluate(
    () => (window as unknown as { noirCalls: unknown[] }).noirCalls,
  );
  expect(calls.at(-1)).toMatchObject({
    method: "zcash_sendTransaction",
    params: [{ amount: "2", fundingSource: "shielded" }],
  });
  await expect(page.locator(".state")).toContainText("Watching", { timeout: 25_000 });
  await expect(page.getByRole("button", { name: "Drop the price" })).toHaveCount(0);
  await page.getByRole("button", { name: "Stop and return ZEC" }).click();
  await expect(page.locator(".state")).toContainText("Finished", { timeout: 25_000 });
  expect(errors).toEqual([]);
});

test("refuses addresses that would lose the money", async ({ page }) => {
  await passkeys(page);
  await openArm(page, "2 ZEC, stop 400, into USDT");
  const to = page.getByLabel("Dollars go to");
  const home = page.getByLabel("Unsold ZEC returns to");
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
  await openArm(page, "2 ZEC, stop 400, into USDT");
  await page.getByLabel("Dollars go to").fill(ADDRESS);
  await page.getByLabel("Unsold ZEC returns to").fill(HOME);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.locator(".arm .error")).toHaveText("Nothing was signed.");
  expect(await page.evaluate(() => localStorage.getItem("ripcord.plan"))).toBeNull();
});
