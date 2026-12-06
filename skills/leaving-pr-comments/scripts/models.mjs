// Compares model names and ids, such as "Claude Opus 5.5 high", "claude-opus-5-5-20260101" and
// "us.anthropic.claude-opus-5-5-v1:0", so a model cannot review its own change under another name.
// The same file ships in every skill that compares models; a test keeps the copies identical.

/** Effort, context and alias words that do not change which model it is. */
const IGNORED_TOKENS = new Set([
  'low',
  'medium',
  'high',
  'xhigh',
  'max',
  'latest',
  '1m',
  'thinking',
]);

/** Provider and region prefixes that do not change which model it is. */
const PREFIX_TOKENS = new Set(['us', 'eu', 'apac', 'global', 'anthropic', 'google', 'models']);

/** Display-name families and the vendor word their ids start with. */
export const FAMILY_VENDOR = new Map([
  ['opus', 'claude'],
  ['sonnet', 'claude'],
  ['haiku', 'claude'],
  ['fable', 'claude'],
]);

/**
 * Splits a model name or id into canonical tokens: lowercase words and version numbers, with
 * effort words, date stamps, provider prefixes and `-v1:0` suffixes removed, and the vendor word
 * added to a bare family name ("Opus 5.5" becomes claude opus 5 5).
 * @param {string} model Model name or id.
 * @returns {string[]} Canonical tokens.
 */
export function modelTokens(model) {
  const raw = model
    .toLowerCase()
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/(?:^|[-_@\s.])v\d+(?::\d+)?$/, ' ')
    .split(/[^a-z0-9]+/)
    .filter((token) => token !== '');
  /** @type {string[]} */
  const tokens = [];
  for (const token of raw) {
    if (IGNORED_TOKENS.has(token)) continue;
    if (tokens.length === 0 && PREFIX_TOKENS.has(token)) continue;
    // Date stamps: 20260101, or 2026 01 01 split by separators.
    if (/^\d{8}$/.test(token) || /^(?:19|20)\d{2}$/.test(token)) continue;
    tokens.push(token);
  }
  // Drop the month and day left behind by a split date (2026-01-01 leaves 01 01).
  if (/(?:^|[^0-9])(?:19|20)\d{2}[-_./]\d{2}[-_./]\d{2}/.test(model)) tokens.splice(-2, 2);
  for (const token of tokens) {
    const vendor = FAMILY_VENDOR.get(token);
    if (vendor !== undefined && !tokens.includes(vendor)) {
      tokens.unshift(vendor);
      break;
    }
  }
  return tokens;
}

/**
 * Compares two model names or ids.
 * @param {string} a First model.
 * @param {string} b Second model.
 * @returns {'same' | 'different' | 'unsure'} `unsure` when one is empty or names only part of
 *   the other (such as "Opus" and "claude-opus-5-5"); callers treat it like `same` and refuse.
 */
export function compareModels(a, b) {
  const left = modelTokens(a);
  const right = modelTokens(b);
  if (left.length === 0 || right.length === 0) return 'unsure';
  if (left.join(' ') === right.join(' ')) return 'same';
  const [short, long] = left.length <= right.length ? [left, right] : [right, left];
  return short.every((token) => long.includes(token)) ? 'unsure' : 'different';
}
