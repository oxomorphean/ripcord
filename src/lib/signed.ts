import { fromBase58, toBase58 } from "./base58";
import type { FirmOffer, Pair } from "./hold";
import { DOLLARS, ZEC, type Dollar } from "./plan";
import { Refusal } from "./refusal";

/**
 * NEAR signs every quote it gives. The page checks that signature itself before it shows an address
 * to pay, so nothing between NEAR and this browser, our own server included, can put another address
 * in its place. The signed quote is kept, because it is what settles a dispute with NEAR.
 */

/** The key 1Click signs with, as published in its SDK (defuse-protocol/one-click-sdk-typescript). */
export const NEAR_KEY = "reYaWhvwu8Jzo3WUM3zhn6VrhuMEF4eADL17qtRVifc";

type Fields = Record<string, unknown>;
/** 1Click's answer as it arrived. */
export interface SignedQuote {
  quoteRequest: Fields;
  quote: Fields;
  timestamp: string;
  signature: string;
}

const names = (text: string) => text.trim().split(/\s+/);
/** What NEAR signs, as in its SDK. A name in the "if set" lists counts only where it has a value. */
const REQUEST = names(`
  dry swapType slippageTolerance originAsset depositType destinationAsset amount
  refundTo refundType recipient recipientType deadline`);
const REQUEST_IF_SET = names(`
  quoteWaitingTimeMs referral virtualChainRecipient virtualChainRefundRecipient customRecipientMsg`);
const QUOTE = names(`
  amountIn amountInFormatted amountInUsd minAmountIn
  amountOut amountOutFormatted amountOutUsd minAmountOut`);
const QUOTE_IF_SET = names(`
  depositAddress depositMemo deadline timeWhenInactive timeEstimate refundFee withdrawFee`);

const encoder = new TextEncoder();
const bytes = (text: string) => {
  const found = fromBase58(text.replace(/^ed25519:/, ""));
  if (!found) throw new Error("not_base58");
  return found as Uint8Array<ArrayBuffer>;
};

/** The text NEAR puts its signature under: a hash of the signed fields in alphabetical order. */
export async function signedText({ quoteRequest, quote, timestamp }: SignedQuote) {
  const fields: Fields = {};
  for (const name of REQUEST) fields[name] = quoteRequest[name];
  for (const name of REQUEST_IF_SET) if (quoteRequest[name]) fields[name] = quoteRequest[name];
  // Where both have a deadline, the one of the quote counts.
  for (const name of QUOTE) fields[name] = quote[name];
  if (!quoteRequest.dry)
    for (const name of QUOTE_IF_SET) if (quote[name]) fields[name] = quote[name];
  fields.timestamp = timestamp;
  const text = JSON.stringify(fields, Object.keys(fields).sort());
  const hash = await crypto.subtle.digest("SHA-256", encoder.encode(text));
  return encoder.encode(toBase58(new Uint8Array(hash)));
}

const load = (key: string) =>
  crypto.subtle.importKey("raw", bytes(key), "Ed25519", false, ["verify"]);

/** Browsers learned this kind of signature between 2023 and 2025. */
export async function canCheck(): Promise<boolean> {
  return load(NEAR_KEY).then(
    () => true,
    () => false,
  );
}

export async function isSigned(answer: SignedQuote, key = NEAR_KEY): Promise<boolean> {
  try {
    const text = await signedText(answer);
    return await crypto.subtle.verify("Ed25519", await load(key), bytes(answer.signature), text);
  } catch {
    return false;
  }
}

/** An old quote keeps its signature, but NEAR sends back what is paid to it. */
export const isRecent = ({ timestamp }: SignedQuote, now = Date.now()) =>
  Math.abs(now - Date.parse(timestamp)) <= 3_600_000;

export interface Ask {
  amount: bigint;
  into: Dollar;
  pair: Pair;
  /** How far under the quote the swap may still land, in percent. */
  room: number;
}

/** Whether NEAR signed an answer to this question, and not to somebody else's. */
function answers({ quoteRequest: asked, quote }: SignedQuote, ask: Ask): boolean {
  const amount = ask.amount.toString();
  return (
    asked.dry === false &&
    asked.swapType === "EXACT_INPUT" &&
    asked.originAsset === ZEC.assetId &&
    asked.depositType === "ORIGIN_CHAIN" &&
    asked.destinationAsset === DOLLARS[ask.into].assetId &&
    asked.recipientType === "DESTINATION_CHAIN" &&
    String(asked.recipient).toLowerCase() === ask.pair.to.toLowerCase() &&
    asked.refundType === "ORIGIN_CHAIN" &&
    asked.refundTo === ask.pair.home &&
    asked.amount === amount &&
    quote.amountIn === amount &&
    Number(asked.slippageTolerance) <= Math.round(ask.room * 100) &&
    !asked.virtualChainRecipient &&
    !asked.virtualChainRefundRecipient &&
    // A payment that needs a memo would be lost, because no wallet is told of one.
    !quote.depositMemo
  );
}

/** Turns NEAR's answer into an address to pay, or refuses it. */
export async function readOffer(
  answer: SignedQuote,
  ask: Ask,
  key?: string,
  now?: number,
): Promise<FirmOffer> {
  if (!(await isSigned(answer, key)) || !answers(answer, ask) || !isRecent(answer, now))
    throw new Refusal("not_signed", 502);
  const { quote } = answer;
  return {
    address: String(quote.depositAddress ?? ""),
    amountOut: String(quote.amountOut),
    minOut: String(quote.minAmountOut),
    seconds: Number(quote.timeEstimate ?? 0),
    proof: answer,
  };
}
