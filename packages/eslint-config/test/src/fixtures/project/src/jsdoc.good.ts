/** Options for a store. */
export interface Options {
  /** Most values kept at once. */
  limit: number;
}

/** Keeps recent values in memory. */
export class Store {
  /** Values by key. */
  private readonly items = new Map<string, string>();

  /**
   * Creates an empty store.
   * @param options How many values to keep.
   */
  constructor(private readonly options: Options) {}

  /**
   * Reads one value.
   * @param key The value's key.
   * @returns The value, or undefined when absent.
   */
  get(key: string): string | undefined {
    return this.items.size > this.options.limit ? undefined : this.items.get(key);
  }
}

/**
 * Builds the cache key for a user.
 * @param id The user id.
 * @returns The key.
 */
export const userKey = (id: string): string => `user:${id}`;

/**
 * Sorts names without changing the input.
 * @param names Names to sort.
 * @returns A sorted copy.
 */
export function sortNames(names: readonly string[]): string[] {
  return names.toSorted((a, b) => a.localeCompare(b));
}
