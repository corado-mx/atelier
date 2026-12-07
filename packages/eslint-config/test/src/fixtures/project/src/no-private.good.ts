/** Counts clicks. */
export class Counter {
  /** Clicks so far. */
  private count = 0;

  /**
   * Adds one click.
   * @returns The new count.
   */
  click(): number {
    this.count += 1;
    return this.count;
  }
}
