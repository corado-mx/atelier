// Reading JSON safely without type assertions.

/** A JSON object. */
export interface JsonObject {
  readonly [key: string]: unknown;
}

/**
 * Tells whether a parsed JSON value is a plain object.
 * @param value The value.
 * @returns True for an object that is not null or an array.
 */
export function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads an optional string property from a JSON object.
 * @param object The JSON object.
 * @param key Property name.
 * @returns The string value, or undefined if missing or not a string.
 */
export function readString(object: JsonObject, key: string): string | undefined {
  const value = object[key];
  return typeof value === 'string' ? value : undefined;
}

/**
 * Reads an optional boolean property from a JSON object.
 * @param object The JSON object.
 * @param key Property name.
 * @returns The boolean value, or undefined if missing or not a boolean.
 */
export function readBoolean(object: JsonObject, key: string): boolean | undefined {
  const value = object[key];
  return typeof value === 'boolean' ? value : undefined;
}

/**
 * Reads an optional number property from a JSON object.
 * @param object The JSON object.
 * @param key Property name.
 * @returns The finite number value, or undefined if missing or not a finite number.
 */
export function readNumber(object: JsonObject, key: string): number | undefined {
  const value = object[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

/**
 * Reads a string array property from a JSON object.
 * @param object The JSON object.
 * @param key Property name.
 * @returns The string array, or undefined if missing or any item is not a string.
 */
export function readStringArray(object: JsonObject, key: string): readonly string[] | undefined {
  const value = object[key];
  if (!Array.isArray(value)) return undefined;
  const result: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') return undefined;
    result.push(item);
  }
  return result;
}
