// Reading JSON safely.

/** A JSON object. */
export interface JsonObject {
  readonly [key: string]: unknown;
}

/**
 * Tells whether a parsed JSON value is an object.
 * @param value The value.
 * @returns True for an object that is not an array.
 */
export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
