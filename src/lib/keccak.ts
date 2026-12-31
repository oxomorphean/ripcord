/** Keccak-256 with Ethereum's original padding, which Node's sha3-256 does not use. */

const MASK = (1n << 64n) - 1n;
const ROUND: bigint[] = [];
const SHIFT: number[] = Array(25).fill(0);
const MOVE: number[] = Array(25).fill(0);

{
  let lfsr = 1;
  for (let round = 0; round < 24; round += 1) {
    let constant = 0n;
    for (let j = 0; j < 7; j += 1) {
      if (lfsr & 1) constant ^= 1n << BigInt((1 << j) - 1);
      lfsr = lfsr & 0x80 ? ((lfsr << 1) ^ 0x71) & 0xff : lfsr << 1;
    }
    ROUND.push(constant);
  }
  let x = 1;
  let y = 0;
  for (let t = 0; t < 24; t += 1) {
    SHIFT[x + 5 * y] = (((t + 1) * (t + 2)) / 2) % 64;
    [x, y] = [y, (2 * x + 3 * y) % 5];
  }
  for (let px = 0; px < 5; px += 1)
    for (let py = 0; py < 5; py += 1) MOVE[px + 5 * py] = py + 5 * ((2 * px + 3 * py) % 5);
}

const rotate = (value: bigint, by: number) =>
  by ? ((value << BigInt(by)) | (value >> BigInt(64 - by))) & MASK : value;

function permute(a: bigint[]) {
  for (let round = 0; round < 24; round += 1) {
    const c = [0, 1, 2, 3, 4].map((x) => a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20]);
    for (let x = 0; x < 5; x += 1) {
      const d = c[(x + 4) % 5] ^ rotate(c[(x + 1) % 5], 1);
      for (let y = 0; y < 25; y += 5) a[x + y] ^= d;
    }
    const b: bigint[] = Array(25);
    for (let i = 0; i < 25; i += 1) b[MOVE[i]] = rotate(a[i], SHIFT[i]);
    for (let y = 0; y < 25; y += 5)
      for (let x = 0; x < 5; x += 1)
        a[x + y] = b[x + y] ^ (~b[((x + 1) % 5) + y] & MASK & b[((x + 2) % 5) + y]);
    a[0] ^= ROUND[round];
  }
}

export function keccak256(input: Uint8Array): string {
  const rate = 136;
  const padded = new Uint8Array(Math.ceil((input.length + 1) / rate) * rate);
  padded.set(input);
  padded[input.length] ^= 0x01;
  padded[padded.length - 1] ^= 0x80;
  const state: bigint[] = Array(25).fill(0n);
  const view = new DataView(padded.buffer);
  for (let block = 0; block < padded.length; block += rate) {
    for (let i = 0; i < rate / 8; i += 1) state[i] ^= view.getBigUint64(block + i * 8, true);
    permute(state);
  }
  const out = new DataView(new ArrayBuffer(32));
  for (let i = 0; i < 4; i += 1) out.setBigUint64(i * 8, state[i], true);
  return [...new Uint8Array(out.buffer)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
