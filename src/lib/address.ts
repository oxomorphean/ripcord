import { keccak256 } from "./keccak";

/** Address checks that catch a mistyped character before any money is sent to it. */

export type EvmCheck = "ok" | "invalid" | "checksum" | "contract";

const encoder = new TextEncoder();

export function checksumAddress(address: string): string {
  const bare = address.toLowerCase().replace(/^0x/, "");
  const hash = keccak256(encoder.encode(bare));
  return (
    "0x" +
    [...bare].map((char, i) => (parseInt(hash[i], 16) >= 8 ? char.toUpperCase() : char)).join("")
  );
}

/** A mixed-case address carries its own checksum. One in a single case has none to check. */
export function checkEvm(address: string, contracts: readonly string[] = []): EvmCheck {
  if (!/^0x[0-9a-fA-F]{40}$/.test(address) || /^0x0{40}$/.test(address)) return "invalid";
  const bare = address.slice(2);
  const mixed = bare !== bare.toLowerCase() && bare !== bare.toUpperCase();
  if (mixed && checksumAddress(address) !== address) return "checksum";
  if (contracts.some((contract) => contract.toLowerCase() === address.toLowerCase()))
    return "contract";
  return "ok";
}

export type ZcashKind = "unified" | "sapling" | "transparent";

const BECH32 = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

function bech32(address: string): { prefix: string; constant: number } | null {
  if (address !== address.toLowerCase() && address !== address.toUpperCase()) return null;
  const lower = address.toLowerCase();
  const mark = lower.lastIndexOf("1");
  if (mark < 1 || lower.length - mark < 7) return null;
  const prefix = lower.slice(0, mark);
  const data = [...lower.slice(mark + 1)].map((char) => BECH32.indexOf(char));
  if (data.includes(-1)) return null;
  const codes = [...prefix].map((char) => char.charCodeAt(0));
  let check = 1;
  for (const value of [...codes.map((c) => c >> 5), 0, ...codes.map((c) => c & 31), ...data]) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => {
      if ((top >> i) & 1) check ^= g;
    });
  }
  return { prefix, constant: check >>> 0 };
}

const BASE58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";

function base58(text: string): Uint8Array | null {
  let value = 0n;
  for (const char of text) {
    const digit = BASE58.indexOf(char);
    if (digit < 0) return null;
    value = value * 58n + BigInt(digit);
  }
  const bytes: number[] = [];
  while (value > 0n) {
    bytes.unshift(Number(value & 255n));
    value >>= 8n;
  }
  for (const char of text) {
    if (char !== "1") break;
    bytes.unshift(0);
  }
  return Uint8Array.from(bytes);
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource));
}

/** Mainnet Zcash addresses only: unified (u1), Sapling (zs1) and transparent (t1, t3). */
export async function checkZcash(address: string): Promise<ZcashKind | null> {
  if (/^u1/i.test(address)) {
    const read = bech32(address);
    // Unified addresses use bech32m and are far longer than a Bitcoin one.
    return read?.prefix === "u" && read.constant === 0x2bc830a3 && address.length >= 60
      ? "unified"
      : null;
  }
  if (/^zs1/i.test(address)) {
    const read = bech32(address);
    return read?.prefix === "zs" && read.constant === 1 && address.length === 78 ? "sapling" : null;
  }
  if (/^t[13]/.test(address)) {
    const bytes = base58(address);
    if (!bytes || bytes.length !== 26) return null;
    const version = (bytes[0] << 8) | bytes[1];
    if (version !== 0x1cb8 && version !== 0x1cbd) return null;
    const check = await sha256(await sha256(bytes.slice(0, 22)));
    return [0, 1, 2, 3].every((i) => check[i] === bytes[22 + i]) ? "transparent" : null;
  }
  return null;
}

export function shorten(address: string, head = 6, tail = 4): string {
  return address.length <= head + tail + 1
    ? address
    : `${address.slice(0, head)}…${address.slice(-tail)}`;
}

/** ZIP-321 payment link, opened by any Zcash wallet. */
export function zcashUri(address: string, amount: string): string {
  return `zcash:${address}?amount=${amount}`;
}
