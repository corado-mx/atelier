/**
 * Reads the name from JSON text.
 * @param text JSON text.
 * @returns The name.
 */
export function readName(text: string): unknown {
  return JSON.parse(text).name;
}
