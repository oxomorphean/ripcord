/** An SVG path through these points, exact to a tenth of a pixel. */
export const draw = (points: [x: number, y: number][]) =>
  points.map(([x, y], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y.toFixed(1)}`).join("");

/**
 * Where the lowest and the highest of every `few` values stand, in their order. A line through only
 * these is as light as it can be, and still shows a flash that lasted one minute.
 */
export function extremes(values: number[], few: number): number[] {
  const found: number[] = [];
  for (let i = 0; i < values.length; i += few) {
    const some = values.slice(i, i + few);
    const ends = [some.indexOf(Math.min(...some)), some.indexOf(Math.max(...some))];
    found.push(...ends.sort((a, b) => a - b).map((end) => i + end));
  }
  return found;
}
