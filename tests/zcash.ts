const CHARS = "qpzry9x8gf2tvdw0s3jn54khce6mua7l";

/** Encodes bytes the way Zcash writes shielded addresses. The keys behind them do not exist. */
export function shieldedAddress(kind: "zs" | "u"): string {
  const bytes = Array.from({ length: kind === "zs" ? 43 : 83 }, (_, i) => (i * 37 + 11) & 255);
  const bits = bytes.map((byte) => byte.toString(2).padStart(8, "0")).join("");
  const data = (bits.padEnd(Math.ceil(bits.length / 5) * 5, "0").match(/.{5}/g) ?? []).map((five) =>
    parseInt(five, 2),
  );
  const codes = [...kind].map((char) => char.charCodeAt(0));
  let check = 1;
  for (const value of [
    ...codes.map((c) => c >> 5),
    0,
    ...codes.map((c) => c & 31),
    ...data,
    ...Array<number>(6).fill(0),
  ]) {
    const top = check >>> 25;
    check = ((check & 0x1ffffff) << 5) ^ value;
    [0x3b6a57b2, 0x26508e6d, 0x1ea119fa, 0x3d4233dd, 0x2a1462b3].forEach((g, i) => {
      if ((top >> i) & 1) check ^= g;
    });
  }
  check ^= kind === "zs" ? 1 : 0x2bc830a3;
  const tail = [5, 4, 3, 2, 1, 0].map((i) => (check >>> (5 * i)) & 31);
  return `${kind}1${[...data, ...tail].map((value) => CHARS[value]).join("")}`;
}
