/**
 * Loads the state.
 * @returns {string} The state.
 */
export function load() {
  return 'state';
}

/** Marks the run as failed without stopping it. */
export function fail() {
  process.exitCode = 1;
}

/**
 * @typedef {object} Entry
 * @property {string} name The entry's name.
 */

/**
 * Lists the names of some entries.
 * @param {Entry[]} entries The entries.
 * @returns {string[]} Their names.
 */
export function names(entries) {
  /** @type {string[]} */
  const result = [];
  for (const entry of entries) result.push(entry.name);
  return result;
}
