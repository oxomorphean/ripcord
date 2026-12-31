/**
 * QR codes for payment links: byte mode, medium error correction, versions 1 to 10 (up to 213
 * characters). Written out here so that no outside code sits between a deposit address and a camera.
 */

/** Per version: error correction words per block, then [blocks, data words] groups. */
const BLOCKS: [number, [number, number][]][] = [
  [10, [[1, 16]]],
  [16, [[1, 28]]],
  [26, [[1, 44]]],
  [18, [[2, 32]]],
  [24, [[2, 43]]],
  [16, [[4, 27]]],
  [18, [[4, 31]]],
  [
    22,
    [
      [2, 38],
      [2, 39],
    ],
  ],
  [
    22,
    [
      [3, 36],
      [2, 37],
    ],
  ],
  [
    26,
    [
      [4, 43],
      [1, 44],
    ],
  ],
];
const ALIGN = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i += 1) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
  x = (x << 1) ^ (x & 128 ? 0x11d : 0);
}
const times = (a: number, b: number) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function correction(data: number[], count: number): number[] {
  let generator = [1];
  for (let i = 0; i < count; i += 1) {
    const next = Array<number>(generator.length + 1).fill(0);
    generator.forEach((value, j) => {
      next[j] ^= value;
      next[j + 1] ^= times(value, EXP[i]);
    });
    generator = next;
  }
  const rest = [...data, ...Array<number>(count).fill(0)];
  for (let i = 0; i < data.length; i += 1) {
    const lead = rest[i];
    if (lead) generator.forEach((value, j) => (rest[i + j] ^= times(value, lead)));
  }
  return rest.slice(data.length);
}

function words(bytes: Uint8Array, version: number): number[] {
  const [ecc, groups] = BLOCKS[version - 1];
  const room = groups.reduce((sum, [blocks, size]) => sum + blocks * size, 0);
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };
  push(4, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  bytes.forEach((byte) => push(byte, 8));
  push(0, Math.min(4, room * 8 - bits.length));
  while (bits.length % 8) bits.push(0);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8) data.push(parseInt(bits.slice(i, i + 8).join(""), 2));
  for (let pad = 0xec; data.length < room; pad ^= 0xec ^ 0x11) data.push(pad);

  const blocks: number[][] = [];
  let at = 0;
  for (const [count, size] of groups)
    for (let i = 0; i < count; i += 1) blocks.push(data.slice(at, (at += size)));
  const checks = blocks.map((block) => correction(block, ecc));
  const out: number[] = [];
  for (let i = 0; i < Math.max(...blocks.map((block) => block.length)); i += 1)
    for (const block of blocks) if (i < block.length) out.push(block[i]);
  for (let i = 0; i < ecc; i += 1) for (const check of checks) out.push(check[i]);
  return out;
}

const MASKS: ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function penalty(grid: boolean[][]): number {
  const size = grid.length;
  let score = 0;
  let dark = 0;
  const lines = [grid, grid.map((_, c) => grid.map((row) => row[c]))];
  for (const side of lines)
    for (const line of side) {
      let run = 1;
      for (let i = 1; i <= size; i += 1) {
        if (i < size && line[i] === line[i - 1]) run += 1;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      const text = line.map((on) => (on ? 1 : 0)).join("");
      for (const pattern of ["10111010000", "00001011101"])
        for (let i = text.indexOf(pattern); i >= 0; i = text.indexOf(pattern, i + 1)) score += 40;
    }
  for (let r = 0; r < size; r += 1)
    for (let c = 0; c < size; c += 1) {
      if (grid[r][c]) dark += 1;
      if (
        r &&
        c &&
        grid[r][c] === grid[r - 1][c] &&
        grid[r][c] === grid[r][c - 1] &&
        grid[r][c] === grid[r - 1][c - 1]
      )
        score += 3;
    }
  return score + Math.floor(Math.abs((dark * 100) / (size * size) - 50) / 5) * 10;
}

/** Rows of dark and light modules, without the quiet zone. */
export function qr(text: string): boolean[][] {
  const bytes = new TextEncoder().encode(text);
  const version =
    BLOCKS.findIndex(([, groups], i) => {
      const room = groups.reduce((sum, [blocks, size]) => sum + blocks * size, 0);
      return bytes.length + (i < 9 ? 2 : 3) <= room;
    }) + 1;
  if (!version) throw new Error("too_long");
  const size = 17 + version * 4;
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false));
  const set = (r: number, c: number, on: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    grid[r][c] = on;
    fixed[r][c] = true;
  };
  for (const [top, left] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ])
    for (let r = -1; r <= 7; r += 1)
      for (let c = -1; c <= 7; c += 1) {
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(top + r, left + c, ring !== 2 && ring <= 3);
      }
  for (let i = 8; i < size - 8; i += 1) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  const centres = ALIGN[version - 1];
  for (const r of centres)
    for (const c of centres) {
      // Three of them would land on a finder; the ones on the timing lines are drawn.
      if ([r, c].every((at) => at === 6 || at === centres.at(-1)) && !(r === c && r !== 6))
        continue;
      for (let y = -2; y <= 2; y += 1)
        for (let x = -2; x <= 2; x += 1)
          set(r + y, c + x, Math.max(Math.abs(y), Math.abs(x)) !== 1);
    }
  const format = (mask: number) => {
    // Medium error correction is 00, so the five data bits are the mask alone.
    let rest = mask << 10;
    for (let i = 14; i >= 10; i -= 1) if ((rest >> i) & 1) rest ^= 0x537 << (i - 10);
    const value = ((mask << 10) | rest) ^ 0x5412;
    for (let i = 0; i < 15; i += 1) {
      const on = Boolean((value >> i) & 1);
      if (i < 6) set(i, 8, on);
      else if (i < 8) set(i + 1, 8, on);
      else if (i === 8) set(8, 7, on);
      else set(8, 14 - i, on);
      if (i < 8) set(8, size - 1 - i, on);
      else set(size - 15 + i, 8, on);
    }
    set(size - 8, 8, true);
  };
  format(0);
  if (version >= 7) {
    let rest = version << 12;
    for (let i = 17; i >= 12; i -= 1) if ((rest >> i) & 1) rest ^= 0x1f25 << (i - 12);
    const value = (version << 12) | rest;
    for (let i = 0; i < 18; i += 1) {
      const on = Boolean((value >> i) & 1);
      set(Math.floor(i / 3), size - 11 + (i % 3), on);
      set(size - 11 + (i % 3), Math.floor(i / 3), on);
    }
  }

  const stream = words(bytes, version).flatMap((word) =>
    Array.from({ length: 8 }, (_, i) => Boolean((word >> (7 - i)) & 1)),
  );
  let at = 0;
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right -= 1;
    for (let i = 0; i < size; i += 1) {
      const r = up ? size - 1 - i : i;
      for (const c of [right, right - 1]) if (!fixed[r][c]) grid[r][c] = stream[at++] ?? false;
    }
  }

  let best = { score: Infinity, mask: 0 };
  const flip = (mask: number) => {
    for (let r = 0; r < size; r += 1)
      for (let c = 0; c < size; c += 1)
        if (!fixed[r][c] && MASKS[mask](r, c)) grid[r][c] = !grid[r][c];
  };
  for (let mask = 0; mask < 8; mask += 1) {
    flip(mask);
    format(mask);
    const score = penalty(grid);
    if (score < best.score) best = { score, mask };
    flip(mask);
  }
  flip(best.mask);
  format(best.mask);
  return grid;
}
