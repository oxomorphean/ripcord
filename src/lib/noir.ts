/**
 * NoirWallet, spoken to directly through the provider it injects. These are the same calls its own
 * adapter makes (zcash_requestAccounts, zcash_getBalance, zcash_sendTransaction).
 */

interface Provider {
  request<T = unknown>(args: { method: string; params?: readonly unknown[] }): Promise<T>;
}
declare global {
  interface Window {
    noirwallet?: { isNoirWallet?: boolean; zcash?: Provider };
  }
}

const provider = (): Provider | null =>
  typeof window !== "undefined" && window.noirwallet?.isNoirWallet
    ? (window.noirwallet.zcash ?? null)
    : null;

export const hasNoir = () => provider() !== null;

interface Accounts {
  transparent?: string;
  shielded?: string;
}

/** Where ZEC can come back to. NEAR pays transparent addresses only; the wallet can shield it again. */
export async function noirAddress(): Promise<string> {
  const noir = provider();
  if (!noir) throw new Error("no_wallet");
  const accounts = await noir.request<Accounts>({ method: "zcash_requestAccounts" });
  if (!accounts?.transparent) throw new Error("no_transparent_address");
  return accounts.transparent;
}

/** The owner said no, so nothing was sent. Any other failure leaves that open. */
export class Declined extends Error {}

const NO = /reject|den(y|ied)|declin|cancel|insufficient/i;

function saidNo(problem: unknown): boolean {
  const { code, message } = (problem ?? {}) as { code?: unknown; message?: unknown };
  return code === 4001 || (typeof message === "string" && NO.test(message));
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
 */
export async function noirPay(to: string, amount: string): Promise<string | null> {
  const noir = provider();
  if (!noir) throw new Declined("no_wallet");
  try {
    await noir.request({ method: "zcash_requestAccounts" });
  } catch {
    // Not connected, so it was never asked to pay.
    throw new Declined("not_connected");
  }
  try {
    return txIn(
      await noir.request({
        method: "zcash_sendTransaction",
        params: [{ to, amount, fundingSource: "shielded" }],
      }),
    );
  } catch (problem) {
    if (saidNo(problem)) throw new Declined("said_no");
    throw problem;
  }
}
