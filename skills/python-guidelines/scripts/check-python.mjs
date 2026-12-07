#!/usr/bin/env node
// Checks a Python project for the python-guidelines rules that ruff and mypy leave open: a missing
// docstring on any module, def or class (private ones too), `__all__`, imports in `__init__.py`,
// `Any` and `cast` imports, name-mangled `__names`, suppression comments without a code or a
// reason, Python files outside src/ and test/, test folders with `__init__.py`, and the
// pyproject.toml settings the gate needs.
// Usage: node check-python.mjs [<project-folder>] [--json]   (default: the current folder)
// Exit codes: 0 nothing found, 1 at least one finding, 2 usage error or no Python project.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Folders never searched. */
const SKIP_DIRS = new Set([
  '.git',
  '.venv',
  'venv',
  '__pycache__',
  'node_modules',
  'build',
  'dist',
]);

/** Top-level folders where Python files belong. */
const SOURCE_DIRS = new Set(['src', 'test', 'tests']);

/**
 * The Python lines in bugfix status, from a table in the skill that people update by hand when a
 * line changes status (each October).
 */
export const PYTHON_LINES = JSON.parse(
  readFileSync(fileURLToPath(new URL('../references/python-lines.json', import.meta.url)), 'utf8'),
);

/** Shortest days of `exclude-newer` the rules accept. */
const MIN_COOLDOWN_DAYS = 3;

/** mypy settings that must be true on top of `strict`. */
const MYPY_FLAGS = ['disallow_any_explicit', 'disallow_any_unimported', 'warn_unreachable'];

/** mypy error codes that must be enabled. */
const MYPY_CODES = [
  'ignore-without-code',
  'redundant-expr',
  'truthy-bool',
  'possibly-undefined',
  'explicit-override',
  'exhaustive-match',
  'deprecated',
];

/** ruff selectors that must never be ignored: they keep docstrings and annotations. */
const REQUIRED_RUFF = /^(?:ALL|D|D1|D10[0-7]?|ANN\d*)$/;

/** Rule codes and what each one asks for. */
export const RULES = {
  'docstring-missing': 'Every module, class and def has a docstring, private ones too',
  'dunder-all': 'No __all__: a module is public unless its name starts with an underscore',
  'init-import': 'An __init__.py holds its docstring only: no imports, no re-exports',
  'init-code': 'An __init__.py holds its docstring only: no other code',
  'no-any': 'No typing.Any: give the value a real type, or object and narrow it',
  'no-cast': 'No typing.cast: narrow with isinstance or a TypeGuard',
  'name-mangling': 'Private is one leading underscore, never a name-mangled __name',
  'suppression-without-code': 'A type: ignore or noqa comment names the codes it silences',
  'suppression-without-reason': 'A type: ignore or noqa comment ends with # and the reason',
  'test-init': 'Test folders hold no __init__.py; pytest runs with --import-mode=importlib',
  'tests-folder': 'Tests live in test/, the same folder TypeScript packages use',
  'src-layout': 'Package code lives in src/<import_name>/; tests in test/',
  'pyproject-missing': 'The project has a pyproject.toml',
  'pyproject-unreadable': 'pyproject.toml is valid TOML',
  'lockfile-missing': 'uv.lock is committed; run uv lock',
  'requires-python': '[project] requires-python starts at a bugfix line and accepts the newest',
  'uv-cooldown': '[tool.uv] exclude-newer is a rolling window of at least 3 days',
  'uv-required-version': '[tool.uv] required-version pins the uv CI uses: ==X.Y.Z',
  'uv-prerelease': '[tool.uv] prerelease = "disallow" (uv\'s default is if-necessary-or-explicit)',
  'uv-preview': 'No uv preview features',
  'ruff-select-all': '[tool.ruff.lint] select = ["ALL"]',
  'ruff-preview': 'No ruff preview mode',
  'ruff-ignore-reason': 'Each ignored ruff rule has a # reason on its line',
  'ruff-ignore-required': 'Docstring (D) and annotation (ANN) rules are never ignored',
  'mypy-strict': '[tool.mypy] strict = true',
  'mypy-setting': 'mypy bans explicit Any, enables the extra error codes and weakens nothing',
  'mypy-override': 'A [[tool.mypy.overrides]] entry only lets one package skip missing imports',
  'pytest-warnings': 'pytest turns warnings into errors: filterwarnings = ["error"]',
  'pytest-import-mode': 'pytest runs with --import-mode=importlib',
  'pytest-strict': 'pytest runs with strict = true',
  'pytest-testpaths': 'pytest testpaths = ["test"]',
};

/**
 * @typedef {object} Finding
 * @property {string} file Path relative to the project folder.
 * @property {number} line 1-based line number, or 0 when the finding is about the whole file.
 * @property {string} code Stable rule code, a key of RULES.
 * @property {string} message What is wrong.
 */

// ---------------------------------------------------------------------------------------------
// TOML: the subset pyproject.toml uses (TOML 1.0 plus multi-line inline tables).
// ---------------------------------------------------------------------------------------------

/**
 * @typedef {object} TomlMeta
 * @property {Map<number, boolean>} comments 1-based lines that hold a comment, mapped to whether the
 *   comment is the whole line.
 * @property {WeakMap<unknown[], number[]>} items Each array, mapped to the 1-based line of each item.
 */

/**
 * Parses TOML text into plain objects. Dates and times are kept as strings.
 * @param {string} text TOML source.
 * @param {TomlMeta} [meta] When given, filled with comment lines and array item lines.
 * @returns {Record<string, unknown>} The document.
 * @throws {Error} With the line number when the text is not valid TOML.
 */
export function parseToml(text, meta) {
  /** @type {Record<string, unknown>} */
  const root = {};
  let current = root;
  let i = 0;
  /** @type {number[]} */
  const lineStarts = [0];
  for (let k = 0; k < text.length; k += 1) if (text[k] === '\n') lineStarts.push(k + 1);

  /**
   * Finds the 1-based line of a position.
   * @param {number} at Index in the text.
   * @returns {number} The line.
   */
  const lineAt = (at) => {
    let low = 0;
    let high = lineStarts.length - 1;
    while (low < high) {
      const mid = Math.ceil((low + high) / 2);
      if (lineStarts[mid] <= at) low = mid;
      else high = mid - 1;
    }
    return low + 1;
  };

  /** Skips a comment that starts at the current position, recording its line. */
  const skipComment = () => {
    const line = lineAt(i);
    meta?.comments.set(line, text.slice(lineStarts[line - 1], i).trim() === '');
    while (i < text.length && text[i] !== '\n') i += 1;
  };

  /**
   * Throws a parse error at the current position.
   * @param {string} message What was expected.
   * @returns {never} Never returns.
   */
  const fail = (message) => {
    const line = text.slice(0, i).split('\n').length;
    throw new Error(`pyproject.toml line ${line}: ${message}`);
  };

  /** Skips spaces and tabs. */
  const skipSpaces = () => {
    while (text[i] === ' ' || text[i] === '\t') i += 1;
  };

  /** Skips spaces, tabs, newlines and comments. */
  const skipBlank = () => {
    for (;;) {
      skipSpaces();
      if (text[i] === '#') skipComment();
      else if (text[i] === '\n' || text[i] === '\r') i += 1;
      else return;
    }
  };

  /**
   * Reads one escape sequence after a backslash in a basic string.
   * @returns {string} The character it stands for.
   */
  const readEscape = () => {
    const c = text[i];
    i += 1;
    /** @type {Record<string, string>} */
    const simple = { b: '\b', t: '\t', n: '\n', f: '\f', r: '\r', e: '\x1b', '"': '"', '\\': '\\' };
    if (c in simple) return simple[c];
    const width = c === 'u' ? 4 : c === 'U' ? 8 : c === 'x' ? 2 : 0;
    if (width === 0) fail(`unknown escape \\${c}`);
    const hex = text.slice(i, i + width);
    if (!/^[0-9a-fA-F]+$/.test(hex) || hex.length !== width) fail('bad unicode escape');
    i += width;
    return String.fromCodePoint(Number.parseInt(hex, 16));
  };

  /**
   * Reads a string of any of the four kinds, starting at its opening quote.
   * @returns {string} The string value.
   */
  const readString = () => {
    const quote = text[i];
    const multi = text.startsWith(quote.repeat(3), i);
    i += multi ? 3 : 1;
    if (multi && text[i] === '\n') i += 1;
    else if (multi && text.startsWith('\r\n', i)) i += 2;
    let out = '';
    for (;;) {
      if (i >= text.length) fail('unclosed string');
      const c = text[i];
      if (multi && text.startsWith(quote.repeat(3), i)) {
        // Up to two quotes may sit right before the closing three.
        let extra = 0;
        while (extra < 2 && text[i + 3 + extra] === quote) extra += 1;
        out += quote.repeat(extra);
        i += 3 + extra;
        return out;
      }
      if (!multi && c === quote) {
        i += 1;
        return out;
      }
      if (!multi && c === '\n') fail('newline in a single-line string');
      if (quote === '"' && c === '\\') {
        i += 1;
        if (multi && /^[ \t]*\r?\n/.test(text.slice(i))) {
          // A line-ending backslash trims the newline and the whitespace after it.
          while (/[ \t\r\n]/.test(text[i] ?? '')) i += 1;
        } else out += readEscape();
      } else {
        out += c;
        i += 1;
      }
    }
  };

  /**
   * Reads a dotted key.
   * @returns {string[]} The key parts.
   */
  const readKey = () => {
    /** @type {string[]} */
    const parts = [];
    for (;;) {
      skipSpaces();
      if (text[i] === '"' || text[i] === "'") parts.push(readString());
      else {
        const bare = /^[A-Za-z0-9_-]+/.exec(text.slice(i));
        if (bare === null) fail('expected a key');
        parts.push(bare[0]);
        i += bare[0].length;
      }
      skipSpaces();
      if (text[i] !== '.') return parts;
      i += 1;
    }
  };

  /**
   * Reads any value.
   * @returns {unknown} The value.
   */
  const readValue = () => {
    const c = text[i];
    if (c === '"' || c === "'") return readString();
    if (c === '[') {
      i += 1;
      /** @type {unknown[]} */
      const items = [];
      /** @type {number[]} */
      const lines = [];
      meta?.items.set(items, lines);
      for (;;) {
        skipBlank();
        if (text[i] === ']') {
          i += 1;
          return items;
        }
        lines.push(lineAt(i));
        items.push(readValue());
        skipBlank();
        if (text[i] === ',') i += 1;
        else if (text[i] !== ']') fail('expected , or ] in an array');
      }
    }
    if (c === '{') {
      i += 1;
      /** @type {Record<string, unknown>} */
      const table = {};
      for (;;) {
        skipBlank();
        if (text[i] === '}') {
          i += 1;
          return table;
        }
        const key = readKey();
        if (text[i] !== '=') fail('expected = in an inline table');
        i += 1;
        skipSpaces();
        assign(table, key, readValue());
        skipBlank();
        if (text[i] === ',') i += 1;
        else if (text[i] !== '}') fail('expected , or } in an inline table');
      }
    }
    const token = /^(?:\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}[\w:.+-]*|[\w:.+-]+)/.exec(text.slice(i));
    if (token === null) fail('expected a value');
    i += token[0].length;
    const word = token[0];
    if (word === 'true') return true;
    if (word === 'false') return false;
    if (/^[+-]?(?:inf|nan)$/.test(word))
      return word.includes('nan')
        ? Number.NaN
        : Number(`${word.startsWith('-') ? '-' : ''}Infinity`);
    if (/^0[xob][0-9a-fA-F_]+$/.test(word)) {
      const base = { x: 16, o: 8, b: 2 }[word[1]] ?? 10;
      return Number.parseInt(word.slice(2).replaceAll('_', ''), base);
    }
    if (/^[+-]?\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d[\d_]*)?$/.test(word)) {
      return Number(word.replaceAll('_', ''));
    }
    if (/^\d{2,4}[-:]/.test(word)) return word;
    return fail(`unknown value "${word}"`);
  };

  /**
   * Sets a dotted key in a table, creating the tables on the way.
   * @param {Record<string, unknown>} table Table to write into.
   * @param {string[]} key Key parts.
   * @param {unknown} value Value.
   */
  function assign(table, key, value) {
    let target = table;
    for (const part of key.slice(0, -1)) target = child(target, part);
    target[key[key.length - 1]] = value;
  }

  /**
   * Returns the sub-table under a key, creating it; for an array of tables, its last table.
   * @param {Record<string, unknown>} table Parent table.
   * @param {string} part Key.
   * @returns {Record<string, unknown>} The sub-table.
   */
  function child(table, part) {
    let next = table[part];
    if (next === undefined) {
      next = {};
      table[part] = next;
    }
    if (Array.isArray(next)) next = next[next.length - 1];
    if (!isTable(next)) fail(`key "${part}" is not a table`);
    return next;
  }

  for (;;) {
    skipBlank();
    if (i >= text.length) return root;
    if (text[i] === '[') {
      const many = text[i + 1] === '[';
      i += many ? 2 : 1;
      const key = readKey();
      if (!text.startsWith(many ? ']]' : ']', i)) fail('expected ] after a table name');
      i += many ? 2 : 1;
      let parent = root;
      for (const part of key.slice(0, -1)) parent = child(parent, part);
      const last = key[key.length - 1];
      if (many) {
        const list = parent[last] ?? [];
        if (!Array.isArray(list)) fail(`key "${last}" is not an array of tables`);
        /** @type {Record<string, unknown>} */
        const table = {};
        list.push(table);
        parent[last] = list;
        current = table;
      } else current = child(parent, last);
    } else {
      const key = readKey();
      if (text[i] !== '=') fail('expected =');
      i += 1;
      skipSpaces();
      assign(current, key, readValue());
    }
    skipSpaces();
    if (text[i] === '#') skipComment();
    if (i < text.length && text[i] !== '\n' && text[i] !== '\r') fail('expected a new line');
  }
}

/**
 * Tells whether a value is a TOML table.
 * @param {unknown} value Any value.
 * @returns {value is Record<string, unknown>} True for a plain object.
 */
function isTable(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Reads a nested value by its key path.
 * @param {unknown} doc Parsed document.
 * @param {string} path Dotted path; parts hold no dots.
 * @returns {unknown} The value, or undefined.
 */
function at(doc, path) {
  /** @type {unknown} */
  let value = doc;
  for (const part of path.split('.')) value = isTable(value) ? value[part] : undefined;
  return value;
}

/**
 * Lists the strings in a value that is a string or an array.
 * @param {unknown} value Any value.
 * @returns {string[]} Its strings.
 */
function strings(value) {
  if (typeof value === 'string') return [value];
  return Array.isArray(value) ? value.filter((item) => typeof item === 'string') : [];
}

// ---------------------------------------------------------------------------------------------
// pyproject.toml settings
// ---------------------------------------------------------------------------------------------

/** Days in one unit of a friendly duration. */
const UNIT_DAYS = { minute: 1 / 1440, hour: 1 / 24, day: 1, week: 7 };

/**
 * Reads the days of an `exclude-newer` value that is a rolling window: a friendly duration such
 * as "3 days" or "72 hours" (units may be combined), or an ISO 8601 duration such as "P3D".
 * @param {string} value The setting.
 * @returns {number | null} Days, or null for a fixed date or an unknown form.
 */
export function cooldownDays(value) {
  const text = value.trim().toLowerCase();
  const part = /(\d+)\s*(minute|min|hour|hr|h|day|d|week|w)s?\b[\s,]*(?:and\s+)?/g;
  let days = 0;
  let used = 0;
  for (const match of text.matchAll(part)) {
    if (match.index !== used) break;
    const unit =
      { min: 'minute', hr: 'hour', h: 'hour', d: 'day', w: 'week' }[match[2]] ?? match[2];
    days += Number(match[1]) * UNIT_DAYS[unit];
    used += match[0].length;
  }
  if (used > 0 && used === text.length) return days;
  const iso = /^p(?:(\d+)w)?(?:(\d+)d)?(?:t(?:(\d+)h)?(?:(\d+)m)?)?$/.exec(text);
  if (iso !== null && /\d/.test(text)) {
    const [, weeks, d, hours, minutes] = iso.map((n) => Number(n ?? 0));
    return weeks * 7 + d + hours / 24 + minutes / 1440;
  }
  return null;
}

/**
 * Splits a version into numbers.
 * @param {string} version Such as "3.15.2".
 * @returns {number[]} Its parts.
 */
function versionParts(version) {
  return version.split('.').map(Number);
}

/**
 * Compares two versions part by part, missing parts read as 0.
 * @param {number[]} a First version.
 * @param {number[]} b Second version.
 * @returns {number} Negative, zero or positive.
 */
function compareVersions(a, b) {
  for (let k = 0; k < Math.max(a.length, b.length); k += 1) {
    const diff = (a[k] ?? 0) - (b[k] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

/**
 * Tells whether a version satisfies one specifier clause such as ">=3.14" or "==3.15.*".
 * @param {number[]} version The version.
 * @param {string} op The operator.
 * @param {string} target The clause's version, maybe ending in ".*".
 * @returns {boolean} True when it matches.
 */
function satisfies(version, op, target) {
  const wildcard = target.endsWith('.*');
  const parts = versionParts(wildcard ? target.slice(0, -2) : target);
  const prefix = (/** @type {number[]} */ p) => p.every((n, k) => version[k] === n);
  const cmp = compareVersions(version, parts);
  if (op === '==' || op === '===') return wildcard ? prefix(parts) : cmp === 0;
  if (op === '!=') return wildcard ? !prefix(parts) : cmp !== 0;
  if (op === '~=') return cmp >= 0 && prefix(parts.slice(0, -1));
  if (op === '>=') return cmp >= 0;
  if (op === '>') return cmp > 0;
  if (op === '<=') return cmp <= 0;
  return cmp < 0;
}

/**
 * Checks `requires-python`: its lower bound is a line in bugfix status, and it accepts the newest
 * bugfix line.
 * @param {string} spec The specifier, such as ">=3.14".
 * @param {string[]} bugfix The bugfix lines, such as ["3.14", "3.15"].
 * @returns {string | null} The problem, or null.
 */
export function checkRequiresPython(spec, bugfix) {
  const clauses = spec.split(',').map((clause) => clause.trim());
  /** @type {Array<{ op: string, target: string }>} */
  const parsed = [];
  for (const clause of clauses) {
    const match = /^(===|~=|==|!=|<=|>=|<|>)\s*(\d+(?:\.\d+)*(?:\.\*)?)$/.exec(clause);
    if (match === null) return `requires-python "${spec}" has a clause this check cannot read`;
    parsed.push({ op: match[1], target: match[2] });
  }
  const lower = parsed
    .filter(({ op }) => ['>=', '>', '~=', '==', '==='].includes(op))
    .map(({ target }) => versionParts(target.replace(/\.\*$/, '')).slice(0, 2).join('.'));
  const newest = [...bugfix]
    .sort((a, b) => compareVersions(versionParts(a), versionParts(b)))
    .at(-1);
  const lines = bugfix.join(' and ');
  if (lower.length === 0) return `requires-python "${spec}" has no lower bound; start at ${lines}`;
  const start = lower.sort((a, b) => compareVersions(versionParts(a), versionParts(b))).at(-1);
  if (start === undefined || !bugfix.includes(start)) {
    return `requires-python "${spec}" starts at ${start}, not a bugfix line (${lines})`;
  }
  const latest = [...versionParts(newest ?? '0'), 999];
  if (!parsed.every(({ op, target }) => satisfies(latest, op, target))) {
    return `requires-python "${spec}" excludes ${newest}, the newest bugfix line`;
  }
  return null;
}

/**
 * Lists the mypy settings in a table that switch a check off.
 * @param {Record<string, unknown>} table `[tool.mypy]` or one override.
 * @param {boolean} override Whether the table is an override, where `ignore_missing_imports` and
 *   `follow_untyped_imports` are allowed.
 * @returns {string[]} The weakening settings, as `key = value`.
 */
function weakenedMypy(table, override) {
  /** @type {string[]} */
  const weak = [];
  for (const [key, value] of Object.entries(table)) {
    if (key === 'overrides' || key === 'module') continue;
    const allowed = override && ['ignore_missing_imports', 'follow_untyped_imports'].includes(key);
    const offWhenFalse = /^(?:strict|disallow_|warn_|check_|no_implicit|extra_checks|strict_)/.test(
      key,
    );
    const offWhenTrue = /^(?:ignore_|allow_|implicit_|follow_untyped_imports$)/.test(key);
    if (key === 'disable_error_code' && strings(value).length > 0) weak.push(`${key}`);
    else if (!allowed && value === false && offWhenFalse) weak.push(`${key} = false`);
    else if (!allowed && value === true && offWhenTrue) weak.push(`${key} = true`);
  }
  return weak;
}

/**
 * Finds ruff ignore entries with no `#` reason on their line or a full-line comment right above,
 * however the ignore list is written: a table, a dotted key, quoted keys or an inline table.
 * @param {string} text pyproject.toml source.
 * @returns {number[]} 1-based line numbers, sorted.
 */
export function ignoresWithoutReason(text) {
  /** @type {TomlMeta} */
  const meta = { comments: new Map(), items: new WeakMap() };
  const doc = parseToml(text, meta);
  /** @type {unknown[]} */
  const lists = [];
  for (const table of [at(doc, 'tool.ruff'), at(doc, 'tool.ruff.lint')]) {
    for (const key of ['ignore', 'extend-ignore']) lists.push(at(table, key));
    for (const key of ['per-file-ignores', 'extend-per-file-ignores']) {
      const perFile = at(table, key);
      if (isTable(perFile)) lists.push(...Object.values(perFile));
    }
  }
  /** @type {Set<number>} */
  const found = new Set();
  for (const list of lists) {
    if (!Array.isArray(list)) continue;
    for (const line of meta.items.get(list) ?? []) {
      if (!meta.comments.has(line) && meta.comments.get(line - 1) !== true) found.add(line);
    }
  }
  return [...found].sort((a, b) => a - b);
}

/**
 * Checks the pyproject.toml settings.
 * @param {string} text pyproject.toml source.
 * @returns {Array<{ line: number, code: string, message: string }>} Findings.
 */
export function checkConfig(text) {
  /** @type {Array<{ line: number, code: string, message: string }>} */
  const findings = [];
  /** @type {Record<string, unknown>} */
  let doc;
  try {
    doc = parseToml(text);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return [{ line: 0, code: 'pyproject-unreadable', message }];
  }
  const lines = text.split('\n');
  /**
   * Finds the line of the first match, for the report.
   * @param {RegExp} pattern Line pattern.
   * @returns {number} 1-based line, or 0.
   */
  const lineOf = (pattern) => lines.findIndex((line) => pattern.test(line)) + 1;
  /**
   * Records a finding.
   * @param {string} code Rule code.
   * @param {string} message What is wrong.
   * @param {RegExp} [near] Pattern of the line the finding is about.
   */
  const add = (code, message, near) => {
    findings.push({ line: near === undefined ? 0 : lineOf(near), code, message });
  };

  const requires = at(doc, 'project.requires-python');
  if (typeof requires !== 'string') {
    add('requires-python', '[project] has no requires-python', /^\s*\[project\]/);
  } else {
    const problem = checkRequiresPython(requires, PYTHON_LINES.bugfix);
    if (problem !== null) add('requires-python', problem, /^\s*requires-python\s*=/);
  }

  const uv = at(doc, 'tool.uv');
  const window = isTable(uv) ? uv['exclude-newer'] : undefined;
  if (typeof window !== 'string') {
    add(
      'uv-cooldown',
      `[tool.uv] has no exclude-newer = "${MIN_COOLDOWN_DAYS} days"`,
      /^\s*\[tool\.uv\]/,
    );
  } else {
    const days = cooldownDays(window);
    if (days === null) {
      const date = /^\s*\d{4}-\d{2}-\d{2}/.test(window);
      add(
        'uv-cooldown',
        date
          ? `exclude-newer "${window}" is a fixed date, not a rolling window`
          : `exclude-newer "${window}" is not a duration this check reads; write "${MIN_COOLDOWN_DAYS} days"`,
        /exclude-newer\s*=/,
      );
    } else if (days < MIN_COOLDOWN_DAYS) {
      add(
        'uv-cooldown',
        `exclude-newer "${window}" is under ${MIN_COOLDOWN_DAYS} days`,
        /exclude-newer\s*=/,
      );
    }
  }
  const pinned = isTable(uv) ? uv['required-version'] : undefined;
  if (typeof pinned !== 'string') {
    add('uv-required-version', '[tool.uv] has no required-version', /^\s*\[tool\.uv\]/);
  } else if (!/^\s*==\s*\d+\.\d+\.\d+\s*$/.test(pinned)) {
    add(
      'uv-required-version',
      `required-version "${pinned}" is not one exact version (==X.Y.Z)`,
      /required-version\s*=/,
    );
  }
  if (!isTable(uv) || uv.prerelease !== 'disallow') {
    add(
      'uv-prerelease',
      '[tool.uv] has no prerelease = "disallow"; uv\'s default lets a dependency pull in a pre-release',
      /^\s*\[tool\.uv\]/,
    );
  }
  if (isTable(uv) && uv.preview === true)
    add('uv-preview', '[tool.uv] turns preview on', /^\s*preview\s*=/);

  const ruff = at(doc, 'tool.ruff');
  const lint = at(doc, 'tool.ruff.lint');
  if (!strings(at(lint, 'select')).includes('ALL')) {
    add('ruff-select-all', '[tool.ruff.lint] does not select "ALL"', /^\s*\[tool\.ruff/);
  }
  for (const key of ['preview', 'lint.preview', 'format.preview']) {
    if (at(ruff, key) === true)
      add('ruff-preview', `[tool.ruff] ${key} is on`, /preview\s*=\s*true/);
  }
  for (const line of ignoresWithoutReason(text)) {
    findings.push({ line, code: 'ruff-ignore-reason', message: 'ignored rule with no # reason' });
  }
  /** @type {string[]} */
  const ignored = [];
  for (const table of [ruff, lint]) {
    for (const key of ['ignore', 'extend-ignore']) ignored.push(...strings(at(table, key)));
    for (const key of ['per-file-ignores', 'extend-per-file-ignores']) {
      const perFile = at(table, key);
      if (isTable(perFile))
        for (const value of Object.values(perFile)) ignored.push(...strings(value));
    }
  }
  for (const rule of new Set(ignored.filter((selector) => REQUIRED_RUFF.test(selector)))) {
    add(
      'ruff-ignore-required',
      `ruff ignores "${rule}", which keeps docstrings or annotations`,
      new RegExp(`["']${rule}["']`),
    );
  }

  const mypy = at(doc, 'tool.mypy');
  if (!isTable(mypy) || mypy.strict !== true) {
    add('mypy-strict', '[tool.mypy] has no strict = true', /^\s*\[tool\.mypy\]/);
  }
  const missingFlags = MYPY_FLAGS.filter((flag) => !isTable(mypy) || mypy[flag] !== true);
  const codes = isTable(mypy) ? strings(mypy.enable_error_code) : [];
  const missingCodes = MYPY_CODES.filter((code) => !codes.includes(code));
  if (missingFlags.length > 0 || missingCodes.length > 0) {
    const parts = [
      ...missingFlags.map((flag) => `${flag} = true`),
      ...(missingCodes.length > 0 ? [`enable_error_code ${missingCodes.join(', ')}`] : []),
    ];
    add('mypy-setting', `[tool.mypy] is missing ${parts.join('; ')}`, /^\s*\[tool\.mypy\]/);
  }
  if (isTable(mypy)) {
    const weak = weakenedMypy(mypy, false);
    if (weak.length > 0) {
      add('mypy-setting', `[tool.mypy] weakens ${weak.join(', ')}`, /^\s*\[tool\.mypy\]/);
    }
    const overrides = Array.isArray(mypy.overrides) ? mypy.overrides : [];
    for (const override of overrides) {
      if (!isTable(override)) continue;
      const weakHere = weakenedMypy(override, true);
      if (weakHere.length > 0) {
        const modules = strings(override.module).join(', ') || '(no module)';
        add(
          'mypy-override',
          `override for ${modules} weakens ${weakHere.join(', ')}`,
          /^\s*\[\[tool\.mypy\.overrides\]\]/,
        );
      }
    }
  }

  const native = at(doc, 'tool.pytest');
  const nativeKeys = isTable(native)
    ? Object.keys(native).filter((key) => key !== 'ini_options')
    : [];
  const pytest = nativeKeys.length > 0 ? native : at(doc, 'tool.pytest.ini_options');
  const where = /^\s*\[tool\.pytest/;
  if (!isTable(pytest)) {
    add('pytest-warnings', 'no [tool.pytest] table', where);
    add('pytest-import-mode', 'no [tool.pytest] table', where);
    add('pytest-strict', 'no [tool.pytest] table', where);
    add('pytest-testpaths', 'no [tool.pytest] table', where);
    return findings;
  }
  const addopts = strings(pytest.addopts).join(' ');
  if (
    !strings(pytest.filterwarnings).includes('error') &&
    !/(?:^|\s)-W\s*(["']?)error\1(?=\s|$)/.test(addopts)
  ) {
    add('pytest-warnings', 'pytest does not turn warnings into errors', where);
  }
  if (!/--import-mode(?:=|\s+)importlib\b/.test(addopts)) {
    add('pytest-import-mode', 'pytest addopts has no --import-mode=importlib', where);
  }
  if (pytest.strict !== true && pytest.strict !== 'true')
    add('pytest-strict', 'pytest strict is off', where);
  if (!strings(pytest.testpaths).some((path) => path.replace(/\/$/, '') === 'test')) {
    add('pytest-testpaths', 'pytest testpaths does not name "test"', where);
  }
  return findings;
}

// ---------------------------------------------------------------------------------------------
// Python source
// ---------------------------------------------------------------------------------------------

/**
 * Blanks out string bodies and comments, keeping quotes, prefixes and line breaks, so rules see
 * only code. Handles triple quotes, string prefixes and quotes nested in f-string fields.
 * @param {string} source Python source.
 * @returns {{ code: string, comments: Array<{ line: number, text: string }> }} Code of the same
 *   length, and every comment with its 1-based line.
 */
export function blankNonCode(source) {
  let out = '';
  /** @type {Array<{ line: number, text: string }>} */
  const comments = [];
  let line = 1;
  let i = 0;

  /**
   * Copies one character as is or as a space, counting lines.
   * @param {boolean} keep Whether to keep the character.
   */
  const emit = (keep) => {
    const c = source[i];
    if (c === '\n') line += 1;
    out += keep || c === '\n' ? c : ' ';
    i += 1;
  };

  /**
   * Reads a string whose opening quote is at the current position, blanking its body.
   * @param {boolean} formatted Whether `{}` fields may hold nested strings.
   */
  const readString = (formatted) => {
    const quote = source[i];
    const delimiter = source.startsWith(quote.repeat(3), i) ? quote.repeat(3) : quote;
    for (let k = 0; k < delimiter.length; k += 1) emit(true);
    let fields = 0;
    while (i < source.length) {
      if (fields === 0 && source.startsWith(delimiter, i)) {
        for (let k = 0; k < delimiter.length; k += 1) emit(true);
        return;
      }
      const c = source[i];
      if (delimiter.length === 1 && c === '\n') return;
      if (c === '\\') {
        emit(false);
        if (i < source.length) emit(false);
      } else if (formatted && c === '{' && source[i + 1] === '{' && fields === 0) {
        emit(false);
        emit(false);
      } else if (formatted && c === '{') {
        fields += 1;
        emit(false);
      } else if (formatted && c === '}' && fields > 0) {
        fields -= 1;
        emit(false);
      } else if (fields > 0 && (c === '"' || c === "'")) {
        const start = out.length;
        readString(false);
        out = out.slice(0, start) + out.slice(start).replace(/[^\n]/g, ' ');
      } else emit(false);
    }
  };

  while (i < source.length) {
    const c = source[i];
    const prefix = /^[rRbBuUfFtT]{1,2}(?=["'])/.exec(source.slice(i, i + 3));
    const startsWord = i === 0 || !/[\w]/.test(source[i - 1]);
    if (c === '#') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? source.length : end;
      comments.push({ line, text: source.slice(i, stop) });
      while (i < stop) emit(false);
    } else if (prefix !== null && startsWord) {
      for (let k = 0; k < prefix[0].length; k += 1) emit(true);
      readString(/[fFtT]/.test(prefix[0]));
    } else if (c === '"' || c === "'") readString(false);
    else emit(true);
  }
  return { code: out, comments };
}

/**
 * Finds where a docstring statement ends: a non-empty string literal standing alone, not part of
 * a longer expression such as `"x".upper()`.
 * @param {string} code Blanked source.
 * @param {string} source Original source.
 * @param {number} start Index of the statement's first character.
 * @returns {number} Index just after the literal, or -1 when the statement is no docstring.
 */
function docstringEnd(code, source, start) {
  const prefix = /^[rRuU]?/.exec(source.slice(start))?.[0] ?? '';
  const open = start + prefix.length;
  const quote = source[open];
  if (quote !== '"' && quote !== "'") return -1;
  const delimiter = source.startsWith(quote.repeat(3), open) ? quote.repeat(3) : quote;
  const close = code.indexOf(delimiter, open + delimiter.length);
  if (close === -1) return -1;
  const body = source.slice(open + delimiter.length, close);
  if (delimiter.length === 1 && body.includes('\n')) return -1;
  if (!/\S/.test(body)) return -1;
  const end = close + delimiter.length;
  const lineEnd = code.indexOf('\n', end);
  const rest = code.slice(end, lineEnd === -1 ? code.length : lineEnd);
  return rest.trim() === '' ? end : -1;
}

/**
 * Finds the first character of the next statement at or after an index, skipping blank and
 * comment-only lines.
 * @param {string} code Blanked source.
 * @param {number} from Index to start at.
 * @returns {number} Index of the statement, or -1.
 */
function nextStatement(code, from) {
  const at = code.slice(from).search(/\S/);
  return at === -1 ? -1 : from + at;
}

/**
 * Tells whether a def or class header that ends at `colon` is followed by a docstring.
 * @param {string} code Blanked source.
 * @param {string} source Original source.
 * @param {number} colon Index of the header's closing colon.
 * @returns {boolean} True when the first statement of the body is a docstring.
 */
function bodyHasDocstring(code, source, colon) {
  const start = nextStatement(code, colon + 1);
  return start !== -1 && docstringEnd(code, source, start) !== -1;
}

/**
 * Finds the colon that ends a def or class header.
 * @param {string} code Blanked source.
 * @param {number} from Index of the keyword.
 * @returns {number} Index of the colon, or -1.
 */
function headerEnd(code, from) {
  let depth = 0;
  for (let j = from; j < code.length; j += 1) {
    const ch = code[j];
    if (ch === '(' || ch === '[' || ch === '{') depth += 1;
    else if (ch === ')' || ch === ']' || ch === '}') depth -= 1;
    else if (ch === ':' && depth === 0) return j;
  }
  return -1;
}

/**
 * Lists the lines of `@overload` stubs: defs whose decorators, each read as a whole expression
 * even when it spans several lines, include `@overload`.
 * @param {string[]} codeLines Blanked lines.
 * @param {Set<string>} typingNames Names the typing modules are imported as.
 * @returns {Set<number>} Line indexes of the overload defs.
 */
function overloadLines(codeLines, typingNames) {
  const modules = [...typingNames].map((name) => `${name}\\.`).join('|');
  const overload = new RegExp(`^@\\s*(?:${modules})?overload\\b`);
  /** @type {Set<number>} */
  const found = new Set();
  /** @type {string[]} */
  let pending = [];
  /** @type {string | null} */
  let current = null;
  let depth = 0;
  codeLines.forEach((line, index) => {
    const text = line.trim();
    if (depth === 0 && text !== '') {
      if (text.startsWith('@')) current = text;
      else {
        if (/^(?:async\s+)?def\b/.test(text) && pending.some((d) => overload.test(d))) {
          found.add(index);
        }
        pending = [];
      }
    } else if (current !== null) current += ` ${text}`;
    for (const ch of line) {
      if (ch === '(' || ch === '[' || ch === '{') depth += 1;
      else if (ch === ')' || ch === ']' || ch === '}') depth = Math.max(depth - 1, 0);
    }
    if (depth === 0 && current !== null) {
      pending.push(current);
      current = null;
    }
  });
  return found;
}

/** A suppression directive at the start of a comment segment. */
const DIRECTIVE =
  /^\s*(?:(type:\s*ignore)(\[[^\]]*\])?|((?:ruff:\s*|flake8:\s*)?noqa)(\s*:\s*[A-Z]+[0-9]+(?:\s*,\s*[A-Z]+[0-9]+)*)?)(?![\w-])/i;

/**
 * Checks the suppression directives in one comment. A comment may chain several
 * (`# type: ignore[x]  # noqa: E501  # reason`); each must name its codes, and the reason is a
 * segment after the last directive.
 * @param {string} text The comment, from its first `#`.
 * @returns {{ code: string, message: string } | null} The finding, or null.
 */
export function checkSuppression(text) {
  const segments = text.split('#').slice(1);
  let last = -1;
  /** @type {string[]} */
  const missing = [];
  segments.forEach((segment, index) => {
    const match = DIRECTIVE.exec(segment);
    if (match === null) return;
    last = index;
    const named = match[1] === undefined ? match[4] : match[2];
    if (named === undefined || named.replace(/[[\]\s,:]/g, '') === '') {
      missing.push(match[1] ?? match[3]);
    }
  });
  if (last === -1) return null;
  if (missing.length > 0) {
    return { code: 'suppression-without-code', message: `${missing.join(', ')} names no code` };
  }
  const reason = segments.slice(last + 1).some((segment) => /\S{2,}/.test(segment));
  return reason
    ? null
    : { code: 'suppression-without-reason', message: 'no # reason after the last directive' };
}

/**
 * Scans one Python file.
 * @param {string} source Python source.
 * @param {{ init?: boolean }} [options] `init`: the file is an `__init__.py`.
 * @returns {Array<{ line: number, code: string, message: string }>} Findings, in line order.
 */
export function scanPython(source, options = {}) {
  const { code, comments } = blankNonCode(source);
  const codeLines = code.split('\n');
  /** @type {Array<{ line: number, code: string, message: string }>} */
  const findings = [];
  /**
   * Records a finding.
   * @param {number} line 1-based line.
   * @param {string} rule Rule code.
   * @param {string} message What is wrong.
   */
  const add = (line, rule, message) => {
    findings.push({ line, code: rule, message });
  };

  /** Names the typing modules are imported as. */
  const typingNames = new Set(['typing', 'typing_extensions']);
  for (const match of code.matchAll(/^[ \t]*import[ \t]+([^\n]*)/gm)) {
    for (const item of match[1].split(',')) {
      const alias = /^\s*(typing|typing_extensions)\s+as\s+([A-Za-z_]\w*)\s*$/.exec(item);
      if (alias !== null) typingNames.add(alias[2]);
    }
  }
  const overloads = overloadLines(codeLines, typingNames);

  const first = nextStatement(code, 0);
  const moduleDocEnd = first === -1 ? -1 : docstringEnd(code, source, first);
  if (moduleDocEnd === -1) {
    const line = first === -1 ? 1 : code.slice(0, first).split('\n').length;
    add(line, 'docstring-missing', 'module has no docstring');
  }
  if (options.init === true) {
    const afterDoc = moduleDocEnd === -1 ? 0 : moduleDocEnd;
    const firstLine = code.slice(0, afterDoc).split('\n').length;
    code
      .slice(afterDoc)
      .split('\n')
      .forEach((text, index) => {
        if (text.trim() === '') return;
        const line = firstLine + index;
        if (/^\s*(?:import\s|from\s+\S+\s+import\b)/.test(text)) {
          add(line, 'init-import', '__init__.py imports or re-exports names');
        } else add(line, 'init-code', '__init__.py holds code besides its docstring');
      });
  }

  for (const match of code.matchAll(/^[ \t]*(?:async[ \t]+)?(def|class)[ \t]+([A-Za-z_]\w*)/gm)) {
    const keyword = match.index + match[0].indexOf(match[1]);
    const line = code.slice(0, match.index).split('\n').length;
    const colon = headerEnd(code, keyword);
    if (colon === -1 || overloads.has(line - 1)) continue;
    if (!bodyHasDocstring(code, source, colon)) {
      add(line, 'docstring-missing', `${match[1]} ${match[2]} has no docstring`);
    }
  }

  for (const match of code.matchAll(
    /^[ \t]*from[ \t]+(typing|typing_extensions)[ \t]+import[ \t]+(\([^)]*\)|(?:[^\n\\]|\\\r?\n)*)/gm,
  )) {
    const line = code.slice(0, match.index).split('\n').length;
    if (/^\s*\*/.test(match[2])) {
      add(line, 'no-any', `star import from ${match[1]} brings in Any and cast`);
    }
    if (/\bAny\b/.test(match[2])) add(line, 'no-any', `imports Any from ${match[1]}`);
    if (/\bcast\b/.test(match[2])) add(line, 'no-cast', `imports cast from ${match[1]}`);
  }

  codeLines.forEach((text, index) => {
    const line = index + 1;
    if (/\b__all__\b/.test(text)) add(line, 'dunder-all', '__all__ lists the public names');
    /**
     * Tells whether the line reads a name through a typing module or its alias.
     * @param {string} name Attribute name.
     * @returns {boolean} True when `<module>.<name>` appears.
     */
    const viaModule = (name) =>
      [...typingNames].some((module) =>
        new RegExp(`(?<![\\w.])${module}\\s*\\.\\s*${name}\\b`).test(text),
      );
    if (viaModule('Any')) add(line, 'no-any', 'uses typing.Any');
    if (viaModule('cast')) add(line, 'no-cast', 'uses typing.cast');
    for (const name of text.matchAll(/(?<![\w])_{2,}[A-Za-z0-9]\w*/g)) {
      if (!name[0].endsWith('__')) add(line, 'name-mangling', `${name[0]} is name-mangled`);
    }
  });

  for (const comment of comments) {
    const finding = checkSuppression(comment.text);
    if (finding !== null) add(comment.line, finding.code, finding.message);
  }
  return findings.sort((a, b) => a.line - b.line);
}

// ---------------------------------------------------------------------------------------------
// Project
// ---------------------------------------------------------------------------------------------

/**
 * Lists the Python files in a project, skipping hidden and build folders and nested projects
 * (a folder with its own pyproject.toml, such as a generated client).
 * @param {string} dir Project folder.
 * @returns {string[]} File paths, sorted.
 */
function listPython(dir) {
  /** @type {string[]} */
  const files = [];
  /**
   * Adds one path, recursing into folders.
   * @param {string} path File or folder.
   */
  const visit = (path) => {
    if (statSync(path).isDirectory()) {
      if (path !== dir && existsSync(join(path, 'pyproject.toml'))) return;
      for (const entry of readdirSync(path)) {
        if (entry.startsWith('.') || SKIP_DIRS.has(entry) || entry.endsWith('.egg-info')) continue;
        visit(join(path, entry));
      }
    } else if (path.endsWith('.py') || path.endsWith('.pyi')) files.push(path);
  };
  if (existsSync(dir)) visit(dir);
  return files.sort();
}

/**
 * Checks a whole project folder.
 * @param {string} root Project folder.
 * @returns {{ files: number, findings: Finding[] }} Files scanned and every finding.
 */
export function checkProject(root) {
  /** @type {Finding[]} */
  const findings = [];
  const pyproject = join(root, 'pyproject.toml');
  if (existsSync(pyproject)) {
    for (const f of checkConfig(readFileSync(pyproject, 'utf8'))) {
      findings.push({ file: 'pyproject.toml', ...f });
    }
  } else {
    findings.push({
      file: 'pyproject.toml',
      line: 0,
      code: 'pyproject-missing',
      message: 'no pyproject.toml',
    });
  }
  if (!existsSync(join(root, 'uv.lock'))) {
    findings.push({
      file: 'uv.lock',
      line: 0,
      code: 'lockfile-missing',
      message: 'no uv.lock; run uv lock and commit it',
    });
  }
  if (existsSync(join(root, 'tests'))) {
    findings.push({
      file: 'tests',
      line: 0,
      code: 'tests-folder',
      message: 'tests live in test/, not tests/',
    });
  }
  const files = listPython(root);
  for (const file of files) {
    const path = relative(root, file).split('\\').join('/');
    const init = basename(file) === '__init__.py';
    if (!SOURCE_DIRS.has(path.split('/')[0])) {
      findings.push({
        file: path,
        line: 0,
        code: 'src-layout',
        message: 'Python file outside src/ and test/; package code lives in src/<import_name>/',
      });
    }
    if (init && /^tests?\//.test(path)) {
      findings.push({
        file: path,
        line: 0,
        code: 'test-init',
        message: 'test folders hold no __init__.py',
      });
    }
    if (file.endsWith('.pyi')) continue;
    for (const f of scanPython(readFileSync(file, 'utf8'), {
      init: init && !/^tests?\//.test(path),
    })) {
      findings.push({ file: path, ...f });
    }
  }
  const inSrc = files.some((file) => relative(root, file).split('\\').join('/').startsWith('src/'));
  if (!inSrc) {
    findings.push({
      file: 'src',
      line: 0,
      code: 'src-layout',
      message: 'no Python files under src/; package code lives in src/<import_name>/',
    });
  }
  return { files: files.length, findings };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {{ values: { json?: boolean }, positionals: string[] }} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      options: { json: { type: 'boolean' } },
      allowPositionals: true,
      strict: true,
    });
    if (parsed.positionals.length > 1) throw new Error('give one project folder');
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write('usage: check-python.mjs [<project-folder>] [--json]\n');
    return 2;
  }
  const root = parsed.positionals[0] ?? '.';
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    process.stderr.write(`no such folder: ${root}\n`);
    return 2;
  }
  const { files, findings } = checkProject(root);
  if (files === 0 && !existsSync(join(root, 'pyproject.toml'))) {
    process.stderr.write(
      `no Python project in ${root}: no pyproject.toml and no .py files in src or test\n`,
    );
    return 2;
  }
  const ok = findings.length === 0;
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify({ ok, root, files, findings }, null, 2)}\n`);
  } else if (ok)
    process.stdout.write(`python guidelines: ${files} files and pyproject.toml, nothing found\n`);
  else {
    for (const f of findings)
      process.stderr.write(`${f.file}:${f.line}: ${f.code}: ${f.message}\n`);
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also when it was started through a
 * symlink such as a package manager's bin link (Node resolves symlinks in `import.meta.url` but not
 * in `process.argv[1]`).
 * @returns {boolean} True when run as a command, false when imported.
 */
function isEntryPoint() {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return import.meta.url === pathToFileURL(realpathSync(entry)).href;
  } catch {
    return false;
  }
}

if (isEntryPoint()) {
  process.exitCode = main(process.argv.slice(2));
}
