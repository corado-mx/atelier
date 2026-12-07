/** Keeps values in memory. */
export class Store {
  /**
   * Reads the stored text.
   * @returns The text.
   */
  read(): string {
    return this.format();
  }

  private format(): string {
    return 'value';
  }
}
