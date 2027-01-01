/** Why something was not done, as a short code the page has words for. */
export class Refusal extends Error {
  override readonly name = "Refusal";
  constructor(
    readonly code: string,
    readonly status = 400,
  ) {
    super(code);
  }

  /** The watcher and the routes are bundled apart, so each has its own copy of this class. */
  static override [Symbol.hasInstance](value: unknown): boolean {
    return value instanceof Error && value.name === "Refusal";
  }
}

/** The code of whatever went wrong, or `other` when it has none. */
export const codeOf = (problem: unknown, other = "other") =>
  problem instanceof Refusal ? problem.code : other;
