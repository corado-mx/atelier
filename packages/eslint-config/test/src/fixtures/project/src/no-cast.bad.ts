/** A parsed config. */
export interface Config {
  /** The config's name. */
  name: string;
}

/**
 * Parses a config without checking it.
 * @param text JSON text.
 * @returns The config.
 */
export function parseConfig(text: string): Config {
  const parsed: unknown = JSON.parse(text);
  return parsed as Config;
}
