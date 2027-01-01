export const NUMBER = String.raw`\d+(?:[.,]\d+)*`;
export const MONEY = String.raw`(?:\$|usdt|usdc|usd|dollars?|do la|dola|do)`;

export const cents = (value: number) => Math.round(value * 100) / 100;

/**
 * "1,250.5", "1.250,5", "0,5" and "1.250" all mean what their writer meant. "4.312" can be four or
 * four thousand; `near` is the size to expect and settles it.
 */
export function readNumber(raw: string, near: number | null = null): number {
  const lastDot = raw.lastIndexOf(".");
  const lastComma = raw.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    const decimal = lastDot > lastComma ? "." : ",";
    const group = decimal === "." ? /,/g : /\./g;
    return Number(raw.replace(group, "").replace(decimal, "."));
  }
  const mark = lastDot >= 0 ? "." : lastComma >= 0 ? "," : "";
  if (!mark) return Number(raw);
  const parts = raw.split(mark);
  if (parts.length > 2) return Number(parts.join(""));
  const small = Number(parts.join("."));
  if (parts[1].length !== 3 || parts[0] === "0" || parts[0].length > 3) return small;
  const large = Number(parts.join(""));
  if (near === null) return large;
  const off = (value: number) => Math.abs(Math.log(value / near));
  return off(small) < off(large) ? small : large;
}
