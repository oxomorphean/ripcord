import { join } from "node:path";
import type { MarketView } from "../view";
import { Refusal } from "../refusal";
import { AgentApi } from "./agent-api";
import { findPayout } from "./bsc";
import { OneClick } from "./oneclick";
import { PriceFeed } from "./prices";
import { Service } from "./service";
import { Store } from "./store";
import { SwapRelay } from "./swaps";

/**
 * The parts one server process shares. Without a NEAR partner key there is no watcher and nothing is
 * stored, so the site runs anywhere, serverless hosts included.
 */
interface App {
  feed: PriceFeed;
  oneclick: OneClick;
  swaps: SwapRelay;
  agents: Service | null;
}

const HOLDER = Symbol.for("ripcord.app");
const setting = (name: string) => process.env[name]?.trim() || undefined;

/** Kept on the process, because the watcher and the routes are bundled apart. */
export function app(): App {
  const holder = globalThis as { [HOLDER]?: App };
  if (!holder[HOLDER]) {
    const oneclick = new OneClick(
      setting("NEAR_INTENTS_ONECLICK_JWT"),
      setting("NEAR_INTENTS_ONECLICK_URL"),
    );
    const feed = new PriceFeed();
    const key = setting("NEAR_INTENTS_AGENT_API_KEY");
    holder[HOLDER] = {
      feed,
      oneclick,
      swaps: new SwapRelay(oneclick),
      agents: key
        ? new Service({
            store: new Store(setting("RIPCORD_DATA") ?? join(process.cwd(), "data")),
            feed,
            api: new AgentApi(key, setting("NEAR_INTENTS_AGENT_API_URL")),
            clock: Date.now,
            confirm: (tx, { plan }) => findPayout(tx, plan.into, plan.address ?? ""),
          })
        : null,
    };
  }
  return holder[HOLDER];
}

export function agents(): Service {
  const found = app().agents;
  if (!found) throw new Refusal("no_partner_key", 503);
  return found;
}

export async function market(): Promise<MarketView> {
  const { feed, oneclick, agents: watcher } = app();
  const reading = await feed.read();
  return {
    at: reading.at,
    price: reading.price,
    sources: reading.used,
    live: watcher?.watching ?? false,
    sealed: oneclick.sealed,
  };
}
