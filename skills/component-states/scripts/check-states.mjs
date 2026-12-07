#!/usr/bin/env node
// Checks that every React component has a stories file beside it with one story per state its
// props can reach: default, disabled, loading, error, empty, long text, each variant, right-to-left,
// and a `play` function when it is interactive. The state list is read from the props type. It
// reads text, not types: it catches honest mistakes, not files written to hide from it.
// Usage: node check-states.mjs [<folder-or-file>...] [--include-ui] [--json]
//   shadcn's generated `components/ui/` folder is skipped unless --include-ui is given.
//   With no path it reads `src/components`.
// Exit codes: 0 every check passes, 1 at least one failure or nothing to check, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Rule codes and the rule each one enforces. */
export const RULES = {
  'stories-missing': 'Every component file has a `<name>.stories.tsx` beside it',
  'state-missing': 'Every state the props can reach has a story whose name holds the state',
  'play-missing': 'An interactive component has a story with a `play` function',
  'no-components': 'There are components to check',
};

/** Component files: React source that is not a story, test, index or declaration. */
const COMPONENT = /\.[jt]sx$/;
/** Files that are never components. */
const NOT_COMPONENT = /\.(?:stories|test|spec)\.[jt]sx$|^index\.[jt]sx$/;
/** Folders never read. */
const SKIP_DIRS = new Set(['node_modules', 'dist', 'build', '.git', 'test', 'tests', 'e2e']);
/** The comment that skips a file that renders no UI of its own, with a reason. */
const NO_STORIES = /component-states:\s*no-stories\s+\S.{3,}/;
/** Prop names that cause each state. */
const STATE_PROPS = {
  Disabled: new Set(['disabled']),
  Loading: new Set(['loading', 'isLoading', 'pending', 'isPending', 'busy']),
  Error: new Set(['error', 'errorMessage', 'isError', 'invalid']),
  LongText: new Set([
    'title',
    'label',
    'name',
    'description',
    'text',
    'heading',
    'message',
    'children',
  ]),
  Rtl: new Set(['dir']),
};
/** Union props whose members are each a state. */
const VARIANT_PROPS = new Set(['variant', 'status', 'state', 'tone', 'intent']);
/** Native props a component can inherit, and whether they bring `disabled`. */
const NATIVE =
  /ComponentProps(?:WithoutRef|WithRef)?<\s*['"](button|input|select|textarea|a)['"]\s*>|\b(Button|Input|Select|Textarea|Anchor)HTMLAttributes\b/;

/**
 * @typedef {object} Failure
 * @property {string} code Rule code from RULES.
 * @property {string} file Path as found.
 * @property {number} line One-based line, or 0 when the whole file is meant.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Report
 * @property {string} file Component file.
 * @property {string} component Component name.
 * @property {string[]} states States its props reach.
 * @property {boolean} interactive Whether it needs a `play` function.
 * @property {string | null} stories Stories file, or null.
 * @property {string[]} exports Story names found.
 */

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
    if (ch === '/' && next === '/') {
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
 * Turns a name such as `project-row` or `in_progress` into `ProjectRow` or `InProgress`.
 * @param {string} name Name.
 * @returns {string} PascalCase name.
 */
export function pascal(name) {
  return name
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .map((part) => (part[0] ?? '').toUpperCase() + part.slice(1))
    .join('');
}

/**
 * Finds the exported component a file is named for, or its first exported PascalCase name.
 * @param {string} file Path.
 * @param {string} code Masked code.
 * @returns {string | null} Component name, or null when the file exports none.
 */
function componentName(file, code) {
  const names = [
    ...code.matchAll(/\bexport\s+(?:default\s+)?(?:function\s+|const\s+|let\s+)([A-Z]\w*)/g),
  ]
    .map((m) => m[1] ?? '')
    .filter((name) => !/^[A-Z0-9_]+$/.test(name));
  const own = pascal(basename(file).replace(/\.[jt]sx$/, ''));
  if (names.includes(own)) return own;
  return names[0] ?? null;
}

/**
 * Skips a type-parameter list such as `<T extends { id: string }>` at an offset.
 * @param {string} code Masked code.
 * @param {number} at Offset of the first character after a name.
 * @returns {number} Offset after the list, or `at` when there is none.
 */
function skipTypeParams(code, at) {
  let k = at;
  while (/\s/.test(code[k] ?? '')) k += 1;
  if (code[k] !== '<') return at;
  let angle = 0;
  for (; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '(' || c === '[') k = matchClose(code, k);
    else if (c === '<') angle += 1;
    else if (c === '>' && code[k - 1] !== '=') {
      angle -= 1;
      if (angle === 0) return k + 1;
    }
  }
  return code.length;
}

/**
 * Reads a type or interface declaration by name, past its type parameters. A type alias gives the
 * text after its `=`; an interface gives its `extends` clause and body. A name that only appears in
 * an import, or anywhere not followed by `=`, `extends` or `{`, is not a declaration.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} name Type name.
 * @returns {{ kind: 'type' | 'interface', text: string } | null} The declaration, or null.
 */
function declaration(code, bare, name) {
  const pattern = new RegExp(
    `^[ \\t]*(?:export\\s+)?(?:declare\\s+)?(type|interface)\\s+${name}\\b`,
    'gm',
  );
  for (const m of code.matchAll(pattern)) {
    const kind = m[1] === 'interface' ? 'interface' : 'type';
    let from = skipTypeParams(code, m.index + m[0].length);
    while (/\s/.test(code[from] ?? '')) from += 1;
    if (kind === 'type') {
      if (code[from] !== '=') continue;
      return { kind, text: bare.slice(from + 1, aliasEnd(code, from + 1)).trim() };
    }
    if (code[from] !== '{' && !code.startsWith('extends', from)) continue;
    const open = code.indexOf('{', from);
    if (open === -1) continue;
    return { kind, text: bare.slice(from, matchClose(code, open) + 1) };
  }
  return null;
}

/**
 * Finds where a type alias's value ends: a top-level `;`, or a new declaration on the next line.
 * @param {string} code Masked code.
 * @param {number} from Offset after the `=`.
 * @returns {number} Offset after the value.
 */
function aliasEnd(code, from) {
  let angle = 0;
  for (let k = from; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '(' || c === '[') k = matchClose(code, k);
    else if (c === '<') angle += 1;
    else if (c === '>' && code[k - 1] !== '=') angle -= 1;
    else if (
      angle <= 0 &&
      (c === ';' ||
        (c === '\n' && /^\s*(?:export|type|interface|function|const)\b/.test(code.slice(k + 1))))
    ) {
      return k;
    }
  }
  return code.length;
}

/**
 * Splits a type expression at its top-level `&` signs.
 * @param {string} text Type text.
 * @returns {string[]} The parts, trimmed.
 */
function intersectionParts(text) {
  const { code } = mask(text);
  /** @type {string[]} */
  const parts = [];
  let angle = 0;
  let from = 0;
  for (let k = 0; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '(' || c === '[') k = matchClose(code, k);
    else if (c === '<') angle += 1;
    else if (c === '>' && code[k - 1] !== '=') angle -= 1;
    else if (c === '&' && angle <= 0) {
      parts.push(text.slice(from, k).trim());
      from = k + 1;
    }
  }
  parts.push(text.slice(from).trim());
  return parts.filter(Boolean);
}

/**
 * Turns a props type expression into the text of its members: wrappers such as `Readonly<>` are
 * unwrapped, top-level `&` parts and named props types declared in the file are read, and an
 * interface's `extends` names are followed. Types used inside a member (`items: Member[]`) are
 * never inlined, so their fields are not read as props.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} expr Type expression.
 * @param {number} depth Nesting left.
 * @returns {string} Props text.
 */
function resolveProps(code, bare, expr, depth = 4) {
  if (depth === 0) return expr;
  return intersectionParts(expr)
    .map((part) => {
      const wrapped = /^(?:Readonly|Required|Partial)\s*<([\s\S]*)>$/.exec(part);
      if (wrapped !== null) return resolveProps(code, bare, wrapped[1] ?? '', depth - 1);
      const named = /^([A-Z]\w*)(?:\s*<[\s\S]*>)?$/.exec(part);
      const found = named === null ? null : declaration(code, bare, named[1] ?? '');
      if (found === null) return part;
      if (found.kind === 'type') return resolveProps(code, bare, found.text, depth - 1);
      const body = found.text.slice(found.text.indexOf('{'));
      const parents = /^extends\s+([\s\S]*?)\s*\{/.exec(found.text)?.[1] ?? '';
      const inherited = parents
        .split(',')
        .map((p) => p.trim())
        .filter(Boolean)
        .map((p) => resolveProps(code, bare, p, depth - 1));
      return [body, ...inherited].join('\n');
    })
    .join('\n');
}

/**
 * Adds the union behind each variant prop typed by an alias, such as `tone?: Tone`, so the
 * members of `type Tone = 'info' | 'warning'` become states.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} text Props text.
 * @returns {string} The props text with `type <Alias> = <union>;` lines added.
 */
function withVariantAliases(code, bare, text) {
  let all = text;
  for (const member of members(text)) {
    if (!VARIANT_PROPS.has(member.name)) continue;
    const alias = /^([A-Z]\w*)$/.exec(member.type.replace(/\s*\|\s*undefined$/, ''))?.[1];
    const found = alias === undefined ? null : declaration(code, bare, alias);
    if (found?.kind === 'type') all += `\ntype ${alias} = ${found.text};`;
  }
  return all;
}

/**
 * Reads the balanced type argument list after an offset of `<`.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {number} open Offset of the `<`.
 * @returns {string[]} The top-level arguments.
 */
function typeArgs(code, bare, open) {
  /** @type {string[]} */
  const args = [];
  let angle = 0;
  let from = open + 1;
  for (let k = open; k < code.length; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '(' || c === '[') k = matchClose(code, k);
    else if (c === '<') angle += 1;
    else if (c === '>' && code[k - 1] !== '=') {
      angle -= 1;
      if (angle === 0) {
        args.push(bare.slice(from, k).trim());
        return args;
      }
    } else if (c === ',' && angle === 1) {
      args.push(bare.slice(from, k).trim());
      from = k + 1;
    }
  }
  return args;
}

/**
 * Finds the props text of a component: its `<Name>Props` type, or the type in its signature.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} name Component name.
 * @returns {string} The props text, empty when none is found.
 */
export function propsText(code, bare, name) {
  return withVariantAliases(code, bare, propsExpr(code, bare, name));
}

/**
 * Finds a component's props and resolves them: its `<Name>Props` type, the type argument of `FC`
 * or `forwardRef`, or the type of its first parameter.
 * @param {string} code Masked code.
 * @param {string} bare Code without comments.
 * @param {string} name Component name.
 * @returns {string} The props text, empty when none is found.
 */
function propsExpr(code, bare, name) {
  if (declaration(code, bare, `${name}Props`) !== null) {
    return resolveProps(code, bare, `${name}Props`);
  }
  const fc = new RegExp(
    `\\bconst\\s+${name}\\s*:\\s*(?:React\\.)?(?:FC|FunctionComponent)\\s*<`,
  ).exec(code);
  if (fc !== null)
    return resolveProps(code, bare, typeArgs(code, bare, fc.index + fc[0].length - 1)[0] ?? '');
  const ref = new RegExp(`\\bconst\\s+${name}\\s*=\\s*(?:React\\.)?forwardRef\\s*<`).exec(code);
  if (ref !== null)
    return resolveProps(code, bare, typeArgs(code, bare, ref.index + ref[0].length - 1)[1] ?? '');
  const sig = new RegExp(
    `\\b(?:function\\s+${name}\\s*(?:<[^>]*>)?\\s*\\(|const\\s+${name}\\s*=\\s*(?:[\\w.]+\\s*(?:<[^>]*>)?\\s*\\(\\s*)*(?:function\\s*\\w*\\s*)?\\()`,
  ).exec(code);
  if (sig === null) return '';
  const open = sig.index + sig[0].length - 1;
  const close = matchClose(code, open);
  for (let k = open + 1; k < close; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '[' || c === '(') k = matchClose(code, k);
    else if (c === ',') return '';
    else if (c === ':')
      return resolveProps(code, bare, bare.slice(k + 1, paramEnd(code, k + 1, close)).trim());
  }
  return '';
}

/**
 * Finds where the first parameter's type ends: a top-level comma, a default, or the closing paren.
 * @param {string} code Masked code.
 * @param {number} from Offset after the colon.
 * @param {number} close Offset of the parameter list's `)`.
 * @returns {number} Offset after the type.
 */
function paramEnd(code, from, close) {
  let angle = 0;
  for (let k = from; k < close; k += 1) {
    const c = code[k] ?? '';
    if (c === '{' || c === '[' || c === '(') k = matchClose(code, k);
    else if (c === '<') angle += 1;
    else if (c === '>' && code[k - 1] !== '=') angle -= 1;
    else if (angle <= 0 && (c === ',' || (c === '=' && code[k + 1] !== '>'))) return k;
  }
  return close;
}

/**
 * Reads the members of every object type in a props text.
 * @param {string} text Props text.
 * @returns {{ name: string, type: string }[]} Members with their type text.
 */
export function members(text) {
  const { code } = mask(text);
  /** @type {{ name: string, type: string }[]} */
  const found = [];
  for (let k = 0; k < code.length; k += 1) {
    if (code[k] !== '{') continue;
    const close = matchClose(code, k);
    const starts = [
      ...code
        .slice(k + 1, close)
        .matchAll(/(?:^|[;,\n])\s*(?:readonly\s+)?(['"]?)([\w$-]+)\1\??\s*[:(]/g),
    ]
      .map((m) => ({ name: m[2] ?? '', at: k + 1 + m.index + m[0].length }))
      .filter((s) => enclosingOpen(code, s.at - 1) === k);
    starts.forEach((s, i) => {
      const next = starts[i + 1];
      const stop = next === undefined ? close : code.lastIndexOf(next.name, next.at);
      found.push({
        name: s.name,
        type: text
          .slice(s.at, stop)
          .replace(/[;,\s]+$/, '')
          .trim(),
      });
    });
    k = close;
  }
  return found;
}

/**
 * Derives the state list and whether the component is interactive from its props text.
 * @param {string} text Props text.
 * @returns {{ states: string[], interactive: boolean }} States and interactivity.
 */
export function deriveStates(text) {
  const states = new Set(['Default']);
  const native = NATIVE.exec(text);
  let interactive = native !== null;
  const element = (native?.[1] ?? native?.[2] ?? '').toLowerCase();
  if (element !== '' && element !== 'a' && element !== 'anchor') states.add('Disabled');
  if (['button', 'a', 'anchor'].includes(element)) states.add('LongText');
  for (const member of members(text)) {
    if (/^on[A-Z]/.test(member.name)) {
      interactive = true;
      continue;
    }
    for (const [state, names] of Object.entries(STATE_PROPS)) {
      if (names.has(member.name)) states.add(state);
    }
    if (/\[\]\s*$|^(?:readonly\s+)?\w+(?:<[^>]*>)?\[\]|\b(?:Readonly)?Array</.test(member.type))
      states.add('Empty');
    if (VARIANT_PROPS.has(member.name)) {
      const alias = /^([A-Z]\w*)$/.exec(member.type.replace(/\s*\|\s*undefined$/, ''))?.[1];
      const union =
        alias === undefined
          ? member.type
          : (new RegExp(`\\btype\\s+${alias}\\s*=([^;]*)`).exec(text)?.[1] ?? member.type);
      for (const lit of union.matchAll(/(['"])([^'"]+)\1/g)) states.add(pascal(lit[2] ?? ''));
    }
  }
  return { states: [...states], interactive };
}

/**
 * Checks one component file against its stories file.
 * @param {string} file Component file.
 * @param {string} source Component text.
 * @param {string | null} storiesFile Stories file, or null when there is none.
 * @param {string} storiesSource Stories text, empty when there is none.
 * @returns {{ report: Report | null, failures: Failure[] }} The report, or null when skipped, and failures.
 */
export function checkComponent(file, source, storiesFile, storiesSource) {
  if (NO_STORIES.test(source)) return { report: null, failures: [] };
  const { code, bare } = mask(source);
  const name = componentName(file, code);
  if (name === null) return { report: null, failures: [] };
  const { states, interactive } = deriveStates(propsText(code, bare, name));
  /** @type {Failure[]} */
  const failures = [];
  /** @type {string[]} */
  let exports = [];
  if (storiesFile === null) {
    failures.push({
      code: 'stories-missing',
      file,
      line: 0,
      message: `${name} has no ${basename(file).replace(/\.([jt]sx)$/, '.stories.$1')} beside it; write one story per state: ${states.join(', ')}`,
    });
  } else {
    const stories = mask(storiesSource).code;
    exports = [...stories.matchAll(/\bexport\s+const\s+([A-Z]\w*)/g)].map((m) => m[1] ?? '');
    const covered = assignStories(states, exports);
    for (const state of states.filter((s) => !covered.has(s))) {
      failures.push({
        code: 'state-missing',
        file: storiesFile,
        line: 0,
        message: `${name} can be ${state} but no story of its own is named for "${state}"`,
      });
    }
    if (interactive && !/\bplay\s*[:(]/.test(stories)) {
      failures.push({
        code: 'play-missing',
        file: storiesFile,
        line: 0,
        message: `${name} is interactive but no story has a play function for hover, focus and press`,
      });
    }
  }
  return {
    report: { file, component: name, states, interactive, stories: storiesFile, exports },
    failures,
  };
}

/**
 * Splits a PascalCase name into its words.
 * @param {string} name Name such as `ErrorMessage` or `StatusInReview`.
 * @returns {string[]} Words such as `Error`, `Message`.
 */
function words(name) {
  return name.match(/[A-Z]+(?![a-z])|[A-Z][a-z0-9]*|[0-9]+/g) ?? [];
}

/**
 * Tells whether a story name is named for a state: the state's words appear in it, whole and in
 * order, and not right after `No`, `Not` or `Without`.
 * @param {string} story Story export name.
 * @param {string} state State name.
 * @returns {boolean} True when the story is named for the state.
 */
function namesState(story, state) {
  const have = words(story);
  const want = words(state);
  for (let i = 0; i + want.length <= have.length; i += 1) {
    if (
      want.every((w, j) => have[i + j]?.toLowerCase() === w.toLowerCase()) &&
      !['no', 'not', 'without'].includes(have[i - 1]?.toLowerCase() ?? '')
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Gives each state its own story, so one story never covers several states.
 * @param {string[]} states States to cover.
 * @param {string[]} stories Story export names.
 * @returns {Set<string>} The states that got a story.
 */
function assignStories(states, stories) {
  /** @type {Map<string, string>} */
  const owner = new Map();
  /**
   * Tries to give a state a story, moving other states to their other stories (augmenting path).
   * @param {string} state State.
   * @param {Set<string>} tried Stories tried in this search.
   * @returns {boolean} True when the state got a story.
   */
  const place = (state, tried) => {
    for (const story of stories.filter((s) => namesState(s, state))) {
      if (tried.has(story)) continue;
      tried.add(story);
      const other = owner.get(story);
      if (other === undefined || place(other, tried)) {
        owner.set(story, state);
        return true;
      }
    }
    return false;
  };
  for (const state of states) place(state, new Set());
  return new Set(owner.values());
}

/**
 * Lists component files under a path.
 * @param {string} path File or folder.
 * @returns {string[]} Files, sorted.
 */
export function findComponents(path, includeUi = false) {
  if (statSync(path).isFile())
    return COMPONENT.test(path) && !NOT_COMPONENT.test(basename(path)) ? [path] : [];
  /** @type {string[]} */
  const files = [];
  for (const entry of readdirSync(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) {
      const shadcn = entry.name === 'ui' && basename(path) === 'components';
      if (!SKIP_DIRS.has(entry.name) && (includeUi || !shadcn)) {
        files.push(...findComponents(full, includeUi));
      }
    } else if (COMPONENT.test(entry.name) && !NOT_COMPONENT.test(entry.name)) files.push(full);
  }
  return files.sort();
}

/**
 * Finds the stories file beside a component.
 * @param {string} file Component file.
 * @returns {string | null} Its path, or null.
 */
function storiesFor(file) {
  const stem = basename(file).replace(/\.[jt]sx$/, '');
  for (const ext of ['tsx', 'ts', 'jsx', 'js']) {
    const candidate = join(dirname(file), `${stem}.stories.${ext}`);
    if (existsSync(candidate)) return candidate;
  }
  return null;
}

/**
 * Checks every component under the given paths.
 * @param {string[]} paths Files or folders.
 * @returns {{ reports: Report[], failures: Failure[] }} Reports and failures.
 */
export function checkPaths(paths, includeUi = false) {
  /** @type {Report[]} */
  const reports = [];
  /** @type {Failure[]} */
  const failures = [];
  const files = paths.flatMap((path) => findComponents(path, includeUi));
  for (const file of files) {
    const stories = storiesFor(file);
    const result = checkComponent(
      file,
      readFileSync(file, 'utf8'),
      stories,
      stories === null ? '' : readFileSync(stories, 'utf8'),
    );
    if (result.report !== null) reports.push(result.report);
    failures.push(...result.failures);
  }
  if (files.length === 0) {
    failures.push({
      code: 'no-components',
      file: paths.length === 1 ? (paths[0] ?? '.') : '.',
      line: 0,
      message: `no component files under ${paths.join(', ')}`,
    });
  }
  return { reports, failures };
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
      options: {
        json: { type: 'boolean', default: false },
        'include-ui': { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    return 2;
  }
  const { values, positionals } = parsed;
  const paths = positionals.length > 0 ? positionals : ['src/components'];
  for (const path of paths) {
    if (!existsSync(path)) {
      process.stderr.write(`no such file or folder: ${path}\n`);
      return 2;
    }
  }
  const { reports, failures } = checkPaths(paths, values['include-ui'] === true);
  const ok = failures.length === 0;
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify({ ok, components: reports, failures }, null, 2)}\n`);
  } else {
    for (const f of failures)
      process.stdout.write(`${relative('.', f.file) || '.'}:${f.line} ${f.code}: ${f.message}\n`);
    process.stdout.write(
      ok
        ? `ok: ${reports.length} components pass\n`
        : `${failures.length} failures in ${reports.length} components\n`,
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
