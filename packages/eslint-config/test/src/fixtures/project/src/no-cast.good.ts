/** A parsed config. */
export interface Config {
  /** The config's name. */
  name: string;
}

/** Log levels, narrowed with `as const`. */
export const levels = ['info', 'error'] as const;

/**
 * Reports whether a parsed value is a Config.
 * @param value Parsed JSON.
 * @returns True when the value has a string name.
 */
export function isConfig(value: unknown): value is Config {
  return (
    typeof value === 'object' && value !== null && typeof Reflect.get(value, 'name') === 'string'
  );
}

/**
 * Parses and checks a config.
 * @param text JSON text.
 * @returns The config.
 */
export function parseConfig(text: string): Config {
  const parsed: unknown = JSON.parse(text);
  if (!isConfig(parsed)) throw new Error('config: "name" must be a string');
  return parsed;
}
