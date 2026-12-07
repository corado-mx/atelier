/** Keeps values in memory. */
export class Store {
  constructor(private readonly limit: number) {}

  /**
   * Reads the limit.
   * @returns Most values kept at once.
   */
  read(): number {
    return this.limit;
  }
}
