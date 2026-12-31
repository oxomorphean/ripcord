/**
 * NoirWallet, spoken to directly through the provider it injects. The calls and what the wallet does
 * with them follow its Provider API (docs.zknoir.com/developers/provider-api) and its source.
 *
 * Reading never opens a window. While the wallet is locked, and it locks itself after 15 minutes, a
 * read gets no answer; a payment asks for the password first and then for a yes.
 */

interface Provider {
  request<T = unknown>(args: { method: string; params?: readonly unknown[] }): Promise<T>;
}
declare global {
  interface Window {
    noirwallet?: { isNoirWallet?: boolean; zcash?: Provider; ethereum?: Provider };
  }
}

const injected = () =>
  typeof window !== "undefined" && window.noirwallet?.isNoirWallet ? window.noirwallet : null;
const provider = (): Provider | null => injected()?.zcash ?? null;

export const hasNoir = () => provider() !== null;
/** Whether the wallet can also say where dollars may go. */
export const hasNoirDollars = () => Boolean(injected()?.ethereum);

interface Accounts {
  transparent?: string;
  shielded?: string;
}
/** Where ZEC lies in the wallet. What NEAR sends back arrives in the open. */
type Purse = "shielded" | "transparent";

/** Nothing was sent. Any other failure leaves that open. */
export class Declined extends Error {
  constructor(readonly why: "said_no" | "short" | "busy" | "no_wallet") {
    super(why);
  }
}

const textOf = (problem: unknown): string => {
  const { message } = (problem ?? {}) as { message?: unknown };
  return typeof message === "string" ? message : "";
};
/** Words the wallet uses when a payment may be out all the same. They win over all the others. */
const UNCLEAR = /check activity|not available yet|timed? ?out|not be confirmed|\balready\b/i;
const NO = /reject|den(y|ied)|declin|cancel/i;
const SHORT = /insufficient|not enough/i;
const BUSY = /temporarily busy|\bsyncing\b|still (loading|running)/i;
/** The wallet does not know this site, or was locked meanwhile. It says so before it pays. */
const STRANGER = /not authorized|connect this site|is locked|\bunlock\b/i;
/** Its other reasons to stop before anything is sent. */
const BEFORE = /reconnect|review (the|a|it) |review a new|not supported|invalid params/i;

function reason(problem: unknown): unknown {
  if ((problem as { code?: unknown } | null)?.code === 4001) return new Declined("said_no");
  const text = textOf(problem);
  if (UNCLEAR.test(text)) return problem;
  if (SHORT.test(text)) return new Declined("short");
  if (BUSY.test(text)) return new Declined("busy");
  return [NO, STRANGER, BEFORE].some((known) => known.test(text))
    ? new Declined("said_no")
    : problem;
}

const connect = (noir: Provider) => noir.request<Accounts>({ method: "zcash_requestAccounts" });

/** Where ZEC can come back to. NEAR pays transparent addresses only; the wallet can shield it again. */
export async function noirAddress(): Promise<string> {
  const noir = provider();
  if (!noir) throw new Declined("no_wallet");
  const accounts = await connect(noir);
  if (!accounts?.transparent) throw new Error("no_transparent_address");
  return accounts.transparent;
}

/** The same without a window, for a wallet that is open and already knows this site. */
export async function noirKnown(): Promise<string | null> {
  const known = await provider()
    ?.request<Accounts | null>({ method: "zcash_getAccounts" })
    .catch(() => null);
  return known?.transparent ?? null;
}

/** An address on BNB Chain that the wallet holds as well. */
export async function noirDollars(): Promise<string | null> {
  const accounts = await injected()?.ethereum?.request<unknown>({ method: "eth_requestAccounts" });
  const [first] = Array.isArray(accounts) ? (accounts as unknown[]) : [];
  return typeof first === "string" ? first : null;
}

/**
 * The most that one payment can be once the wallet has taken its own fee. Null when it does not say:
 * locked, not connected, or still catching up with the chain. The number stays on this page.
 */
export async function noirMost(from: Purse = "shielded", to?: string): Promise<number | null> {
  const noir = provider();
  const ask = async () => {
    const home = await noirKnown();
    if (!noir || !home) return null;
    const answer = await noir.request<{ maxAmount?: unknown } | null>({
      method: "zcash_getMaxTransfer",
      params: [{ to: to ?? home, fundingSource: from }],
    });
    const most = Number(answer?.maxAmount ?? NaN);
    return Number.isFinite(most) ? most : null;
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  // It may first want to read a long stretch of the chain, and a price does not wait for that.
  const enough = new Promise<null>((done) => (timer = setTimeout(() => done(null), 5_000)));
  const answer = ask().catch((problem) => (SHORT.test(textOf(problem)) ? 0 : null));
  return Promise.race([answer, enough]).finally(() => clearTimeout(timer));
}

/** ZEC that NEAR sent back lies in the open until its owner shields it. */
async function purse(to: string, amount: string): Promise<Purse> {
  const hidden = await noirMost("shielded", to);
  if (hidden !== null && hidden >= Number(amount)) return "shielded";
  const open = await noirMost("transparent", to);
  return open === null || open > (hidden ?? 0) ? "transparent" : "shielded";
}

const isTx = (value: unknown): value is string =>
  typeof value === "string" && /^[0-9a-f]{64}$/i.test(value);

/** Finds the transaction id in whatever the wallet answers. */
function txIn(answer: unknown): string | null {
  if (isTx(answer)) return answer;
  if (typeof answer !== "object" || answer === null) return null;
  return Object.values(answer).find(isTx) ?? null;
}

/**
 * Opens NoirWallet's own approval window. The wallet builds the shielded proof and sends it. An
 * answer without a transaction id still means that it was sent: calling it a failure would make the
 * owner pay twice.
 *
 * It is not asked to connect first: that opens a window of its own every time, and a price that falls
 * does not wait for a second yes.
 */
export async function noirPay(to: string, amount: string, back = false): Promise<string | null> {
  const noir = provider();
  if (!noir) throw new Declined("no_wallet");
  const fundingSource = back ? await purse(to, amount) : "shielded";
  const send = () =>
    noir.request({ method: "zcash_sendTransaction", params: [{ to, amount, fundingSource }] });
  try {
    return txIn(
      await send().catch(async (problem: unknown) => {
        const text = textOf(problem);
        if (!STRANGER.test(text) || UNCLEAR.test(text)) throw problem;
        await connect(noir).catch(() => {
          // Not connected, so it was never asked to pay.
          throw new Declined("said_no");
        });
        return send();
      }),
    );
  } catch (problem) {
    throw problem instanceof Declined ? problem : reason(problem);
  }
}

/** Moves ZEC that came back into the shielded pool again. */
export async function noirShield(): Promise<void> {
  const noir = provider();
  if (!noir) throw new Declined("no_wallet");
  await noir.request({ method: "zcash_shieldFunds" }).catch((problem: unknown) => {
    throw reason(problem);
  });
}
