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

/** Opens NoirWallet's own approval window. The wallet builds the shielded proof and sends it. */
export async function noirPay(to: string, amount: string): Promise<string> {
  const noir = provider();
  if (!noir) throw new Error("no_wallet");
  await noir.request({ method: "zcash_requestAccounts" });
  const tx = await noir.request<string>({
    method: "zcash_sendTransaction",
    params: [{ to, amount, fundingSource: "shielded" }],
  });
  if (typeof tx !== "string" || !tx) throw new Error("no_transaction");
  return tx;
}
