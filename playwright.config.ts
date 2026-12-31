import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const macChrome = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const channel = process.env.PLAYWRIGHT_CHANNEL || (existsSync(macChrome) ? "chrome" : undefined);
const next = "node_modules/.bin/next start --hostname 127.0.0.1";
const quiet = { NEXT_TELEMETRY_DISABLED: "1", RIPCORD_SECRET: "" };

/** Two real builds: one without a NEAR key, and one armed against the stand-in for NEAR. */
export default defineConfig({
  testDir: "./e2e",
  fullyParallel: true,
  workers: 4,
  retries: 0,
  timeout: 60_000,
  reporter: "list",
  use: { channel, headless: true, locale: "en-US" },
  projects: [
    {
      name: "practice",
      testMatch: /practice|wallet|server/,
      use: { baseURL: "http://127.0.0.1:3611" },
    },
    // Passkeys need a host name, so this one is opened as localhost.
    { name: "live", testMatch: /live/, use: { baseURL: "http://localhost:3612" } },
  ],
  webServer: [
    {
      command: `${next} --port 3611`,
      url: "http://127.0.0.1:3611/api/market",
      env: {
        ...quiet,
        RIPCORD_DATA: "test-results/data-practice",
        NEAR_INTENTS_AGENT_API_KEY: "",
        NEAR_INTENTS_ONECLICK_URL: "http://127.0.0.1:3690",
      },
    },
    {
      command: "node_modules/.bin/tsx scripts/near-mock.ts",
      port: 3690,
      env: { PORT: "3690", PRICE_FROM: "http://127.0.0.1:3611/api/market" },
    },
    {
      command: "node_modules/.bin/next start --port 3612",
      url: "http://localhost:3612/api/market",
      env: {
        ...quiet,
        RIPCORD_DATA: "test-results/data-live",
        RIPCORD_ORIGIN: "http://localhost:3612",
        NEAR_INTENTS_AGENT_API_KEY: "mock-key",
        NEAR_INTENTS_ONECLICK_URL: "http://127.0.0.1:3690",
        NEAR_INTENTS_AGENT_API_URL: "http://127.0.0.1:3690",
      },
    },
  ],
});
