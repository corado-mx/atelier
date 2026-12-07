/** Greets people. */
export class Greeter {
  /**
   * Greets one person.
   * @param name Who to greet.
   * @returns The greeting.
   */
  greet(name: string): string {
    return this.#format(name);
  }

  /**
   * Builds the greeting text.
   * @param name Who to greet.
   * @returns The greeting.
   */
  #format(name: string): string {
    return `Hello, ${name}`;
  }
}
