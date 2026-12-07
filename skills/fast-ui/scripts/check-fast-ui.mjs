#!/usr/bin/env node
// Checks a React app's source against the fast-ui rules a machine can see in the text: no polling,
// no deprecated loader calls, a rollback beside every optimistic change, no fetching in effects,
// skeletons in route pending components, and every action and shortcut going through one command
// registry that binds safe keys. It reads text, not types: it catches honest mistakes, not code
// written to hide from it.
// Usage: node check-fast-ui.mjs [<folder-or-file>...] [--registry <file>] [--json]
//   With no path it reads `src`. The registry is the one `commands.ts(x)` under the paths, or the
//   file `--registry` names; several `commands.ts` files without `--registry` is an error.
// Exit codes: 0 every check passes, 1 at least one failure or nothing to check, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Rule codes and the rule each one enforces. */
export const RULES = {
  'refetch-interval': 'No `refetchInterval` other than `false`: the server pushes changes',
  'poll-timer': 'No `setInterval` that refetches, invalidates or fetches',
  'deprecated-loader':
    'Loaders call `queryClient.query()`, never `ensureQueryData`, `prefetchQuery` or `fetchQuery`',
  'mutate-without-rollback':
    'An object with `onMutate` has an `onError` beside it (not `undefined` or `null`)',
  'fetch-in-effect': 'No `fetch` or `axios` inside `useEffect`: read data through a query',
  'spinner-pending': 'A route pending component is a skeleton, never a spinner',
  'hotkey-literal': '`useHotkeys` binds keys from the command registry, never a literal key',
  'action-unregistered':
    'An `onClick` or `onSelect` calls `runCommand` with a registered id, or forwards an `on…` prop',
  'registry-missing':
    'Actions and shortcuts exist, so exactly one command registry (`commands.ts` or `--registry`) exists',
  'command-no-keys': 'Every registry command has a shortcut in `keys`',
  'command-duplicate-id': 'Registry ids are unique',
  'command-key-conflict': 'No two commands bind the same key where both scopes are active',
  'command-reserved-key':
    'No command binds a key that assistive technology, the browser or text editing owns',
  'no-files': 'There is source to check',
};

/** Source file extensions that are read. */
const SOURCE = /\.(?:[cm]?[jt]sx?)$/;
/** Files that are tests or stories, not app code. */
const TEST_FILE = /\.(?:test|spec|stories)\.[cm]?[jt]sx?$/;
/** Folders never read: dependencies, build output, tests, and shadcn's own components. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'test', 'tests', 'e2e']);
/** Path piece of shadcn's generated components, which handle events for their callers. */
const UI_KIT = `${sep}components${sep}ui${sep}`;
/** The comment that marks a handler as not being an action, with a reason. */
const NOT_ACTION = /fast-ui:\s*not-an-action\s+\S.{3,}/;
/** What a spinner looks like in source. */
const SPINNER =
  /Spinner|\bLoader2?\b|CircularProgress|animate-spin|role=["']progressbar|<progress\b/;
/** Keywords after which a `/` starts a regular expression. */
const REGEX_KEYWORDS = new Set([
  'return',
  'typeof',
  'case',
  'do',
  'else',
  'in',
  'of',
  'yield',
  'await',
  'void',
  'delete',
  'throw',
  'new',
]);
/** Characters after which a `/` starts a regular expression. */
const REGEX_AFTER = new Set([...'(,=:[!&|?{;+-*%~^']);
/** Modifier names that mean Control on Windows and Linux or Command on macOS. */
const MOD = new Set(['mod', 'ctrl', 'control', 'meta', 'cmd', 'command']);
/** Keys owned by screen readers in any combination. */
const SCREEN_READER_KEYS = new Set(['capslock', 'insert', 'scrolllock']);
/** Keys that must not take a modifier: focus moves and confirms. */
const FOCUS_KEYS = new Set(['tab', 'enter', 'return', 'space', 'escape', 'esc']);
/** Letters that with Control or Command belong to the browser or to text editing. */
const MOD_LETTERS = new Set([...'lrfdtwnzacvxy']);

/**
 * @typedef {object} Failure
 * @property {string} code Rule code from RULES.
 * @property {string} file Path as found.
 * @property {number} line One-based line, or 0 when the whole check is meant.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Command
 * @property {string} id Command id.
 * @property {string} keys Key bindings as written, possibly empty.
 * @property {string} scope Scope name, `global` when not given.
 * @property {string} file Registry file.
 * @property {number} line One-based line of the entry.
 */

/**
 * Blanks comments, and the insides of strings, templates and regular expressions, keeping every
 * offset and newline, so patterns run on code only. JSX text is code; an apostrophe right after a
 * letter, or a quote with no partner on its line, is not taken as a string.
 * @param {string} source File text.
 * @returns {{ code: string, bare: string }} `code` without comments or literal text; `bare` without comments only.
 */
export function mask(source) {
  const code = source.split('');
  const bare = source.split('');
  const n = source.length;
  /** @type {number[]} */
  const templates = [];
  let depth = 0;
  let prev = '';
  let word = '';
  /**
   * Blanks a range in one or both outputs, keeping newlines.
   * @param {string[]} out Output characters.
   * @param {number} from First offset.
   * @param {number} to Offset after the last.
   */
  const blank = (out, from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  /**
   * Scans template text from an offset to its end or to a `${`.
   * @param {number} from Offset after the backtick or the closing brace.
   * @returns {number} Offset to continue from.
   */
  const templateText = (from) => {
    let k = from;
    while (k < n) {
      const c = source[k];
      if (c === '\\') k += 2;
      else if (c === '`') {
        blank(code, from, k);
        return k + 1;
      } else if (c === '$' && source[k + 1] === '{') {
        blank(code, from, k);
        depth += 1;
        templates.push(depth);
        return k + 2;
      } else k += 1;
    }
    blank(code, from, n);
    return n;
  };
  let i = 0;
  while (i < n) {
    const ch = source[i];
    const next = source[i + 1];
    if (ch === '/' && next === '/' && !/\w:$/.test(source.slice(Math.max(0, i - 2), i))) {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
      continue;
    }
    if (ch === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
      continue;
    }
    if ((ch === '"' || ch === "'") && !/\w/.test(source[i - 1] ?? '')) {
      const close = closeOnLine(source, i, ch);
      if (close !== -1) {
        blank(code, i + 1, close);
        i = close + 1;
        prev = ch;
        word = '';
        continue;
      }
    }
    if (ch === '`') {
      i = templateText(i + 1);
      prev = '`';
      word = '';
      continue;
    }
    if (ch === '/' && (REGEX_AFTER.has(prev) || prev === '' || REGEX_KEYWORDS.has(word))) {
      const close = regexEnd(source, i);
      if (close !== -1) {
        blank(code, i + 1, close);
        i = close + 1;
        prev = '/';
        word = '';
        continue;
      }
    }
    if (ch === '{') depth += 1;
    if (ch === '}') {
      if (templates.length > 0 && templates[templates.length - 1] === depth) {
        templates.pop();
        depth -= 1;
        i = templateText(i + 1);
        prev = '`';
        word = '';
        continue;
      }
      depth -= 1;
    }
    if (/\w/.test(ch)) word = /\w/.test(prev) ? word + ch : ch;
    else if (!/\s/.test(ch)) word = '';
    if (!/\s/.test(ch)) prev = ch;
    i += 1;
  }
  return { code: code.join(''), bare: bare.join('') };
}

/**
 * Finds the closing quote of a string on the same line.
 * @param {string} source File text.
 * @param {number} open Offset of the opening quote.
 * @param {string} quote The quote character.
 * @returns {number} Offset of the closing quote, or -1.
 */
function closeOnLine(source, open, quote) {
  for (let k = open + 1; k < source.length; k += 1) {
    const c = source[k];
    if (c === '\\') k += 1;
    else if (c === quote) return k;
    else if (c === '\n') return -1;
  }
  return -1;
}

/**
 * Finds the closing slash of a regular expression literal on the same line.
 * @param {string} source File text.
 * @param {number} open Offset of the opening slash.
 * @returns {number} Offset of the closing slash, or -1.
 */
function regexEnd(source, open) {
  let inClass = false;
  for (let k = open + 1; k < source.length; k += 1) {
    const c = source[k];
    if (c === '\\') k += 1;
    else if (c === '\n') return -1;
    else if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) return k === open + 1 ? -1 : k;
  }
  return -1;
}

/** Closing bracket for each opening one. */
const PAIRS = /** @type {Record<string, string>} */ ({ '(': ')', '[': ']', '{': '}' });

/**
 * Finds the bracket that closes the one at an offset, in masked code.
 * @param {string} code Masked code.
 * @param {number} open Offset of `(`, `[` or `{`.
 * @returns {number} Offset of the closing bracket, or the code's length.
 */
export function matchClose(code, open) {
  let depth = 0;
  for (let k = open; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c in PAIRS) depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      depth -= 1;
      if (depth === 0) return k;
    }
  }
  return code.length;
}

/**
 * Finds the innermost bracket that encloses an offset, in masked code.
 * @param {string} code Masked code.
 * @param {number} at Offset inside.
 * @returns {number} Offset of the enclosing opening bracket, or -1.
 */
export function enclosingOpen(code, at) {
  let depth = 0;
  for (let k = at - 1; k >= 0; k -= 1) {
    const c = code[k] ?? '';
    if (c === ')' || c === ']' || c === '}') depth += 1;
    else if (c in PAIRS) {
      if (depth === 0) return k;
      depth -= 1;
    }
  }
  return -1;
}

/**
 * Tells whether an offset sits directly inside a bracket, not in a nested one.
 * @param {string} code Masked code.
 * @param {number} open Offset of the opening bracket.
 * @param {number} at Offset to test.
 * @returns {boolean} True at the first level.
 */
function atTopLevel(code, open, at) {
  return enclosingOpen(code, at) === open;
}

/**
 * Converts an offset to a one-based line number.
 * @param {string} text File text.
 * @param {number} at Offset.
 * @returns {number} Line number.
 */
function lineOf(text, at) {
  let line = 1;
  for (let k = 0; k < at && k < text.length; k += 1) if (text[k] === '\n') line += 1;
  return line;
}

/**
 * Tells whether the line of an offset, or the line above it, holds the not-an-action marker.
 * @param {string} source File text.
 * @param {number} at Offset.
 * @returns {boolean} True when marked.
 */
function markedNotAction(source, at) {
  const lines = source.split('\n');
  const line = lineOf(source, at) - 1;
  return NOT_ACTION.test(lines[line] ?? '') || NOT_ACTION.test(lines[line - 1] ?? '');
}

/**
 * Reads the value text of an object property, from after its colon to the next top-level comma or
 * the end of the object.
 * @param {string} code Masked code.
 * @param {number} from Offset after the colon.
 * @returns {number} Offset after the value.
 */
function valueEnd(code, from) {
  for (let k = from; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c in PAIRS) k = matchClose(code, k);
    else if (c === ',' || c === '}' || c === ')' || c === ']') return k;
  }
  return code.length;
}

/**
 * Reads the command registry from a file's text.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @returns {Command[] | null} The commands, or null when no `commands` array is found.
 */
export function readRegistry(file, source) {
  const { code, bare } = mask(source);
  const open = registryArray(code);
  if (open === -1) return null;
  const close = matchClose(code, open);
  /** @type {Command[]} */
  const found = [];
  for (let k = open + 1; k < close; k += 1) {
    if (code[k] !== '{' || !atTopLevel(code, open, k)) continue;
    const end = matchClose(code, k);
    const props = topLevelStrings(code, bare, k, end);
    found.push({
      id: props.get('id') ?? '',
      keys: props.get('keys') ?? '',
      scope: props.get('scope') ?? 'global',
      file,
      line: lineOf(source, k),
    });
    k = end;
  }
  return found;
}

/**
 * Finds the `[` that opens the `commands` array, past any type annotation, `=>` included.
 * @param {string} code Masked code.
 * @returns {number} Offset of the `[`, or -1.
 */
function registryArray(code) {
  for (const m of code.matchAll(/\b(?:const|let|var)\s+commands\b\s*/g)) {
    let k = m.index + m[0].length;
    if (code[k] === ':') {
      let angle = 0;
      for (k += 1; k < code.length; k += 1) {
        const c = code[k] ?? '';
        if (c in PAIRS) k = matchClose(code, k);
        else if (c === '<') angle += 1;
        else if (c === '>' && code[k - 1] !== '=') angle -= 1;
        else if (c === '=' && angle <= 0 && code[k + 1] !== '>' && code[k + 1] !== '=') break;
        else if (c === ';') break;
      }
    }
    const rest = /^=\s*\[/.exec(code.slice(k));
    if (rest !== null) return k + rest[0].length - 1;
  }
  return -1;
}

/**
 * Reads the string, or string-array, properties written directly in an object literal.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {number} open Offset of the object's `{`.
 * @param {number} close Offset of its `}`.
 * @returns {Map<string, string>} Each property's text; an array's strings joined with commas.
 */
function topLevelStrings(code, bare, open, close) {
  /** @type {Map<string, string>} */
  const props = new Map();
  for (const m of code.slice(open + 1, close).matchAll(/(?<![\w$.])(\w+)\s*:\s*/g)) {
    const at = open + 1 + m.index;
    if (!atTopLevel(code, open, at) || props.has(m[1] ?? '')) continue;
    const from = at + m[0].length;
    const single = /^(['"`])([^'"`]*)\1/.exec(bare.slice(from, close));
    if (single !== null) {
      props.set(m[1] ?? '', single[2] ?? '');
      continue;
    }
    if (code[from] === '[') {
      const items = bare.slice(from + 1, matchClose(code, from));
      const strings = [...items.matchAll(/(['"`])([^'"`]*)\1/g)].map((x) => x[2] ?? '');
      if (/^[\s,]*$/.test(items.replace(/(['"`])[^'"`]*\1/g, '')))
        props.set(m[1] ?? '', strings.join(', '));
    }
  }
  return props;
}

/**
 * Splits a binding string into its key combinations, lower case, `+`-separated parts.
 * @param {string} keys The `keys` text, such as `'mod+k, ctrl+k'` or `'g>i'`.
 * @returns {string[][]} Each combination's parts.
 */
function combos(keys) {
  return keys
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part !== '')
    .map((part) => part.split('+').map((p) => p.trim()));
}

/**
 * Says why a key combination is reserved, if it is.
 * @param {string[]} parts Lower-case parts of one combination.
 * @returns {string | null} The reason, or null when the combination is free.
 */
export function reservedReason(parts) {
  const key = parts[parts.length - 1] ?? '';
  const modifiers = parts.slice(0, -1);
  const hasMod = modifiers.some((m) => MOD.has(m));
  if (parts.some((p) => SCREEN_READER_KEYS.has(p)))
    return 'screen readers own Caps Lock, Insert and Scroll Lock';
  const control = modifiers.includes('ctrl') || modifiers.includes('control');
  if (control && (modifiers.includes('alt') || modifiers.includes('option'))) {
    return 'Control+Option belongs to VoiceOver';
  }
  if (modifiers.length > 0 && FOCUS_KEYS.has(key))
    return `a modifier with ${key} changes focus or confirms`;
  if (modifiers.length === 1 && modifiers[0] === 'meta' && key.length === 1) {
    return 'Meta with one key is the Windows key; write mod for Control or Command';
  }
  if (key === 'f5') return 'F5 reloads the page';
  if (hasMod && MOD_LETTERS.has(key) && modifiers.length === 1) {
    return `${parts.join('+')} belongs to the browser or to text editing`;
  }
  if (
    hasMod &&
    modifiers.includes('shift') &&
    modifiers.length === 2 &&
    [...'tnwz'].includes(key)
  ) {
    return `${parts.join('+')} belongs to the browser or to text editing`;
  }
  return null;
}

/**
 * Normalizes a combination so that Control and Command compare equal.
 * @param {string[]} parts Lower-case parts.
 * @returns {string} A comparable key.
 */
function conflictKey(parts) {
  const key = parts[parts.length - 1] ?? '';
  const modifiers = [...new Set(parts.slice(0, -1).map((m) => (MOD.has(m) ? 'mod' : m)))].sort();
  return [...modifiers, key].join('+');
}

/**
 * Checks the registry's commands.
 * @param {Command[]} commands Commands from every registry file.
 * @returns {Failure[]} Failures found.
 */
export function checkRegistry(commands) {
  /** @type {Failure[]} */
  const failures = [];
  /** @type {Map<string, Command>} */
  const ids = new Map();
  /** @type {{ key: string, scope: string, id: string }[]} */
  const bound = [];
  for (const command of commands) {
    const where = { file: command.file, line: command.line };
    if (ids.has(command.id)) {
      failures.push({
        code: 'command-duplicate-id',
        ...where,
        message: `command id "${command.id}" is used twice`,
      });
    }
    ids.set(command.id, command);
    if (command.keys.trim() === '') {
      failures.push({
        code: 'command-no-keys',
        ...where,
        message: `command "${command.id}" has no shortcut in keys`,
      });
      continue;
    }
    for (const parts of combos(command.keys)) {
      const reason = reservedReason(parts);
      if (reason !== null) {
        failures.push({
          code: 'command-reserved-key',
          ...where,
          message: `command "${command.id}" binds ${parts.join('+')}: ${reason}`,
        });
      }
      const key = conflictKey(parts);
      const clash = bound.find(
        (b) =>
          b.id !== command.id &&
          b.key === key &&
          (b.scope === command.scope || b.scope === 'global' || command.scope === 'global'),
      );
      if (clash !== undefined) {
        failures.push({
          code: 'command-key-conflict',
          ...where,
          message: `commands "${clash.id}" and "${command.id}" both bind ${key}`,
        });
      }
      bound.push({ key, scope: command.scope, id: command.id });
    }
  }
  return failures;
}

/**
 * Finds each `name:` property key in code, written plain or quoted, outside strings and comments.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} name Property name.
 * @returns {{ key: number, value: number }[]} Offsets of each key and of its value.
 */
function propertyKeys(code, bare, name) {
  /** @type {{ key: number, value: number }[]} */
  const found = [];
  for (const m of code.matchAll(new RegExp(`(?<![\\w$.])${name}\\s*:\\s*`, 'g'))) {
    found.push({ key: m.index, value: m.index + m[0].length });
  }
  for (const m of bare.matchAll(new RegExp(`(['"])${name}\\1\\s*:\\s*`, 'g'))) {
    const end = m.index + name.length + 1;
    if (code[m.index] === m[1] && code[end] === m[1]) {
      found.push({ key: m.index, value: m.index + m[0].length });
    }
  }
  return found;
}

/**
 * Tells whether an offset sits in a type alias or an interface, not in an object value.
 * @param {string} code Masked code.
 * @param {number} at Offset of a property key.
 * @returns {boolean} True in a type.
 */
function inTypeLiteral(code, at) {
  for (let open = enclosingOpen(code, at); open !== -1; open = enclosingOpen(code, open)) {
    const before = code.slice(Math.max(0, open - 200), open);
    if (/\b(?:type\s+\w+(?:<[^>]*>)?\s*=|interface\s+\w+[^{;]*)\s*$/.test(before)) return true;
    if (/[&|<]\s*$/.test(before)) return true;
    if (/\b(?:const|let|var)\s+\w+\s*:\s*$|\)\s*:\s*$/.test(before)) return true;
    if (/[\w$]\??\s*:\s*$/.test(before) && code[enclosingOpen(code, open)] === '(') return true;
    if (/[=(,]\s*$|\breturn\s*$|=>\s*$/.test(before)) return false;
  }
  return false;
}

/**
 * Tells whether a `refetchInterval` value can poll: anything but `false`, a type, or a condition
 * whose branches are never a number.
 * @param {string} value The value's text.
 * @returns {boolean} True when it can poll.
 */
function pollsWith(value) {
  if (/^false$/.test(value)) return false;
  if (/^(?:number|boolean|false|true|undefined|null|[\s|])+$/.test(value)) return false;
  const ternary = /^[^?]+\?([^:]+):(.+)$/s.exec(value);
  if (ternary !== null)
    return [ternary[1], ternary[2]].some((branch) => /^\s*\d[\d_.]*\s*$/.test(branch ?? ''));
  return true;
}

/**
 * Tells whether braces open a destructuring pattern, not an object.
 * @param {string} code Masked code.
 * @param {number} open Offset of the `{`.
 * @returns {boolean} True for a pattern.
 */
function isPattern(code, open) {
  const after = code.slice(matchClose(code, open) + 1, matchClose(code, open) + 40);
  const paren = enclosingOpen(code, open);
  if (paren !== -1 && code[paren] === '(') {
    const afterParams = code.slice(matchClose(code, paren) + 1, matchClose(code, paren) + 40);
    if (/^\s*(?:=>|\{|:)/.test(afterParams)) return true;
  }
  return (
    /^\s*(?:=(?![=>])|:\s*[\w{[(]|from\b)/.test(after) ||
    /\b(?:const|let|var|import|export|type)\s*$/.test(code.slice(Math.max(0, open - 10), open))
  );
}

/**
 * Reads what a name is declared as in the file: a variable's value or a function's body.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} name The name.
 * @returns {string | null} The text, or null when the file does not declare it.
 */
function declaredValue(code, bare, name) {
  const variable = new RegExp(`\\b(?:const|let|var)\\s+${name}\\s*(?::[^=]+)?=\\s*`).exec(code);
  if (variable !== null) {
    const from = variable.index + variable[0].length;
    let end = from;
    for (; end < code.length && code[end] !== ';'; end += 1) {
      const c = code[end] ?? '';
      if (c in PAIRS) end = matchClose(code, end);
      else if (
        c === '\n' &&
        /^\s*(?:export|const|let|var|function|type|interface)\b/.test(code.slice(end + 1))
      )
        break;
    }
    return bare.slice(from, end).trim();
  }
  const fn = new RegExp(`\\bfunction\\s+${name}\\s*\\(`).exec(code);
  if (fn === null) return null;
  const body = code.indexOf('{', matchClose(code, fn.index + fn[0].length - 1));
  return body === -1 ? null : bare.slice(body, matchClose(code, body) + 1);
}

/**
 * Checks one source file.
 * @param {string} file Path for messages.
 * @param {string} source File text.
 * @param {Set<string> | null} registered Registered command ids, or null when there is no registry.
 * @returns {{ failures: Failure[], actions: number }} Failures, and how many handlers and hotkeys it holds.
 */
export function checkSource(file, source, registered) {
  const { code, bare } = mask(source);
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Adds a failure at an offset.
   * @param {string} ruleCode Rule code.
   * @param {number} at Offset.
   * @param {string} message Message.
   */
  const add = (ruleCode, at, message) =>
    failures.push({ code: ruleCode, file, line: lineOf(source, at), message });
  let actions = 0;

  const poll = 'refetchInterval polls; apply server-sent events to the cache instead';
  for (const at of propertyKeys(code, bare, 'refetchInterval')) {
    if (inTypeLiteral(code, at.key)) continue;
    const value = bare.slice(at.value, valueEnd(code, at.value)).trim();
    if (pollsWith(value)) add('refetch-interval', at.key, poll);
  }
  for (const m of code.matchAll(/[{,]\s*refetchInterval\s*(?=[,}])/g)) {
    const open = enclosingOpen(code, m.index + 1);
    if (open !== -1 && !isPattern(code, open)) add('refetch-interval', m.index, poll);
  }
  for (const m of code.matchAll(/\bsetInterval\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const body = code.slice(open, matchClose(code, open));
    if (/\b(?:refetch\w*|invalidateQueries|fetch|axios)\b/.test(body)) {
      add(
        'poll-timer',
        m.index,
        'a timer refetches data; apply server-sent events to the cache instead',
      );
    }
  }
  for (const m of code.matchAll(/\b(ensureQueryData|prefetchQuery|fetchQuery)\b/g)) {
    add(
      'deprecated-loader',
      m.index,
      `${m[1]} is deprecated; call queryClient.query({ ...options, staleTime: 'static' })`,
    );
  }
  for (const m of code.matchAll(/(?<![.\w$])onMutate\b\s*(?=[:(,}])/g)) {
    const open = enclosingOpen(code, m.index);
    if (open === -1 || code[open] !== '{') continue;
    const close = matchClose(code, open);
    const inside = code.slice(open + 1, close);
    if ([...inside.matchAll(/\.\.\./g)].some((s) => atTopLevel(code, open, open + 1 + s.index)))
      continue;
    const rollback = [...inside.matchAll(/(?<![.\w$])onError\b\s*([:(,}])\s*(\w*)/g)].some(
      (e) =>
        atTopLevel(code, open, open + 1 + e.index) &&
        !(e[1] === ':' && (e[2] === 'undefined' || e[2] === 'null')),
    );
    if (!rollback)
      add(
        'mutate-without-rollback',
        m.index,
        'onMutate changes the cache but no onError restores it and says why',
      );
  }
  for (const m of code.matchAll(/\buse(?:Layout)?Effect\s*\(/g)) {
    const open = m.index + m[0].length - 1;
    const body = code.slice(open, matchClose(code, open));
    if (/\bfetch\s*\(|\baxios\b/.test(body)) {
      add(
        'fetch-in-effect',
        m.index,
        'an effect fetches data; read it with useSuspenseQuery and a route loader',
      );
    }
  }
  /**
   * Fails a pending component that is not a skeleton.
   * @param {string} value Its text, comments removed.
   * @param {number} at Offset for the message.
   */
  const pending = (value, at) => {
    const named = /^[\w.]+$/.test(value);
    if (named ? !/Skeleton/.test(value) : !/Skeleton/.test(value) || SPINNER.test(value)) {
      add(
        'spinner-pending',
        at,
        `the pending component ${named ? value : 'shown'} is not a skeleton of the page`,
      );
    }
  };
  for (const name of ['pendingComponent', 'defaultPendingComponent']) {
    for (const at of propertyKeys(code, bare, name)) {
      if (inTypeLiteral(code, at.key)) continue;
      pending(bare.slice(at.value, valueEnd(code, at.value)).trim(), at.key);
    }
    for (const m of code.matchAll(new RegExp(`[{,]\\s*${name}\\s*(?=[,}])`, 'g'))) {
      const open = enclosingOpen(code, m.index + 1);
      if (open === -1 || isPattern(code, open)) continue;
      pending(declaredValue(code, bare, name) ?? name, m.index);
    }
  }
  for (const m of code.matchAll(/\buseHotkeys\s*\(\s*(['"`])?/g)) {
    actions += 1;
    if (m[1] !== undefined)
      add(
        'hotkey-literal',
        m.index,
        'useHotkeys binds a literal key; bind command.keys from the registry',
      );
  }
  if (/\.[jt]sx$/.test(file)) {
    for (const m of code.matchAll(/\bon(?:Click|Select)\s*=\s*\{/g)) {
      actions += 1;
      const open = m.index + m[0].length - 1;
      const close = matchClose(code, open);
      const value = code.slice(open + 1, close).trim();
      if (markedNotAction(source, m.index)) continue;
      if (/^(?:props\.)?on[A-Z]\w*$/.test(value)) continue;
      const calls = [
        ...bare.slice(open, close).matchAll(/\brunCommand\s*\(\s*(?:(['"`])([^'"`]*)\1)?/g),
      ];
      if (calls.length === 0) {
        add(
          'action-unregistered',
          m.index,
          'the handler does not call runCommand; add a registry command, or mark it fast-ui: not-an-action <reason>',
        );
        continue;
      }
      for (const call of calls) {
        const id = call[2];
        if (id !== undefined && !id.includes('${') && registered !== null && !registered.has(id)) {
          add('action-unregistered', m.index, `runCommand("${id}") names no registry command`);
        }
      }
    }
  }
  return { failures, actions };
}

/**
 * Lists source files under a path, skipping tests, stories, dependencies and shadcn's components.
 * @param {string} path File or folder.
 * @returns {string[]} Files, sorted.
 */
export function findFiles(path) {
  if (statSync(path).isFile()) return SOURCE.test(path) ? [path] : [];
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) files.push(...findFiles(full));
    } else if (
      SOURCE.test(entry.name) &&
      !TEST_FILE.test(entry.name) &&
      !entry.name.endsWith('.d.ts')
    ) {
      files.push(full);
    }
  }
  return files.sort();
}

/**
 * Checks a set of files with a registry.
 * @param {string[]} files Source files.
 * @param {string[]} registryFiles Registry files.
 * @returns {{ commands: Command[], failures: Failure[] }} The registry read and every failure.
 */
export function checkFiles(files, registryFiles) {
  /** @type {Command[]} */
  const commands = [];
  let haveRegistry = false;
  for (const file of registryFiles) {
    const read = readRegistry(file, readFileSync(file, 'utf8'));
    if (read !== null) {
      haveRegistry = true;
      commands.push(...read);
    }
  }
  const registered = haveRegistry ? new Set(commands.map((c) => c.id)) : null;
  /** @type {Failure[]} */
  const failures = haveRegistry ? checkRegistry(commands) : [];
  let actions = 0;
  for (const file of files) {
    if (file.includes(UI_KIT) || file.startsWith(`components${sep}ui${sep}`)) continue;
    const result = checkSource(file, readFileSync(file, 'utf8'), registered);
    failures.push(...result.failures);
    actions += result.actions;
  }
  if (!haveRegistry && actions > 0) {
    failures.push({
      code: 'registry-missing',
      file: files[0] ?? '',
      line: 0,
      message: 'actions and shortcuts exist but no commands.ts registry was found',
    });
  }
  return { commands, failures };
}

/**
 * Runs the command line and returns the exit code.
 * @param {string[]} argv Arguments after the script name.
 * @returns {number} Exit code.
 */
export function main(argv) {
  /** @type {ReturnType<typeof parseArgs>} */
  let parsed;
  try {
    parsed = parseArgs({
      args: argv,
      allowPositionals: true,
      options: { json: { type: 'boolean', default: false }, registry: { type: 'string' } },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const paths = positionals.length > 0 ? positionals : ['src'];
  const registryArg = typeof values.registry === 'string' ? values.registry : undefined;
  for (const path of registryArg === undefined ? paths : [...paths, registryArg]) {
    if (!existsSync(path)) {
      process.stderr.write(`no such file or folder: ${path}\n`);
      return 2;
    }
  }
  const files = paths.flatMap(findFiles);
  const registryFiles =
    registryArg !== undefined
      ? [registryArg]
      : files.filter((f) => /^commands\.[cm]?[jt]sx?$/.test(basename(f)));
  const { commands, failures } = checkFiles(files, registryFiles.length > 1 ? [] : registryFiles);
  if (registryFiles.length > 1) {
    failures.push({
      code: 'registry-missing',
      file: registryFiles.join(', '),
      line: 0,
      message: `found ${registryFiles.length} commands.ts files; keep one registry, or name it with --registry`,
    });
  }
  if (files.length === 0) {
    failures.push({
      code: 'no-files',
      file: paths.join(', '),
      line: 0,
      message: 'no source files to check',
    });
  }
  const ok = failures.length === 0;
  if (values.json === true) {
    process.stdout.write(
      `${JSON.stringify({ ok, files, commands: commands.length, failures }, null, 2)}\n`,
    );
  } else {
    for (const f of failures)
      process.stdout.write(`${relative('.', f.file)}:${f.line} ${f.code}: ${f.message}\n`);
    process.stdout.write(
      ok
        ? `ok: ${files.length} files pass\n`
        : `${failures.length} failures in ${files.length} files\n`,
    );
  }
  return ok ? 0 : 1;
}

/**
 * Tells whether this module is the script Node was asked to run, also through a symlink.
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
