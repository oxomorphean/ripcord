/**
 * Finds a place for each level's label. A label hangs under its line, or stands on it when `up` says
 * so, on the side where the ZEC has become dollars. It moves further only when it has to: never over
 * another label, and over a line only when nothing is free.
 *
 * `lines` are heights in pixels, each label takes `size`, and all of them stay between `top` and
 * `bottom`. Returns the top edge of every label.
 */
export function placeLabels(
  lines: number[],
  size: number,
  top: number,
  bottom: number,
  up: boolean[] = [],
): number[] {
  const order = lines.map((y, i) => ({ y, i, up: up[i] ?? false })).sort((a, b) => a.y - b.y);
  const spots = new Set<number>();
  for (const { y } of order)
    for (let n = 0; n < order.length; n += 1) {
      spots.add(y + n * size);
      spots.add(y - (n + 1) * size);
    }
  for (let n = 0; n < order.length; n += 1) {
    spots.add(top + n * size);
    spots.add(bottom - (n + 1) * size);
  }
  const free = [...spots].filter((at) => at >= top && at + size <= bottom).sort((a, b) => a - b);
  // Labels keep the order of their lines, so each one only has to clear the one before it.
  let best: { cost: number; at: number[] } = { cost: Infinity, at: order.map(({ y }) => y) };
  const walk = (n: number, at: number[], cost: number) => {
    if (cost >= best.cost) return;
    if (n === order.length) {
      best = { cost, at };
      return;
    }
    const own = order[n].y;
    for (const spot of free) {
      if (n && spot < at[n - 1] + size - 0.01) continue;
      const struck = lines.filter((y) => y > spot + 1 && y < spot + size - 1).length;
      const away = Math.max(0, spot - own, own - size - spot);
      const wrongSide = spot < own === order[n].up ? 0 : 1;
      walk(n + 1, [...at, spot], cost + struck * 1_000 + away + wrongSide);
    }
  };
  walk(0, [], 0);
  const out = Array<number>(lines.length);
  order.forEach(({ i }, n) => (out[i] = best.at[n]));
  return out;
}

/**
 * The place nearest to `want` where something of this size touches none of the `taken` stretches, or
 * null when there is none.
 */
export function placeBeside(
  want: number,
  size: number,
  top: number,
  bottom: number,
  taken: readonly (readonly [from: number, to: number])[],
): number | null {
  const free = [want, top, bottom - size, ...taken.flatMap(([from, to]) => [from - size, to])]
    .filter((at) => at >= top && at + size <= bottom)
    .filter((at) => taken.every(([from, to]) => at + size <= from + 0.01 || at >= to - 0.01));
  return free.length
    ? free.reduce((best, at) => (Math.abs(at - want) < Math.abs(best - want) ? at : best))
    : null;
}
