#!/usr/bin/env node
// Checks React files for common accessibility mistakes that show in the markup: a click handler on
// an element that is not a control, an image with no `alt`, a field with no label, a positive
// `tabIndex`, and `aria-hidden` on or around something focusable. It reads text, not the rendered
// page: it catches honest mistakes and allows anything it cannot see through, such as spread props.
// Usage: node check-a11y.mjs [<folder-or-file>...] [--include-ui] [--json]
//   shadcn's generated `components/ui/` folder is skipped unless --include-ui is given.
//   With no path it reads `src`.
// Exit codes: 0 every check passes, 1 at least one failure or nothing to check, 2 usage error.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Rule codes and the rule each one enforces. */
export const RULES = {
  'click-without-key':
    'An element that is not a control gets a click handler only with a widget role, a key handler and a tabIndex',
  'img-alt': 'Every <img> has an alt, empty when the image is decorative',
  'field-label': 'Every field has a label, aria-label or aria-labelledby',
  'positive-tabindex': 'No tabIndex above 0',
  'aria-hidden-focusable': 'Nothing focusable is inside or under aria-hidden',
  'no-files': 'There are React files to check',
};

/** Source files read. */
const SOURCE = /\.[jt]sx$/;
/** Files never read. */
const NOT_SOURCE = /\.(?:stories|test|spec)\.[jt]sx$|\.d\.ts$/;
/** Folders never read. */
const SKIP_DIRS = new Set([
  'node_modules',
  'dist',
  'build',
  'coverage',
  'storybook-static',
  '.git',
]);
/** The waiver comment: the rule it waives and a reason. */
const WAIVER = /a11y:\s*allow\s+([a-z-]+)\s+\S.{3,}/g;

/** Native elements that are controls, or that a click on is never an action of its own. */
const NATIVE_CONTROLS = new Set([
  'a',
  'button',
  'input',
  'select',
  'textarea',
  'summary',
  'option',
  'label',
  'audio',
  'video',
  'iframe',
  'area',
  'embed',
  'object',
  'dialog',
  'form',
]);
/** Roles that take focus and keys themselves. */
const WIDGET_ROLES = new Set([
  'button',
  'link',
  'checkbox',
  'switch',
  'slider',
  'spinbutton',
  'textbox',
  'searchbox',
  'combobox',
  'menuitemcheckbox',
  'menuitemradio',
]);
/** Roles inside a composite widget whose parent handles the keys and focus. */
const CHILD_ROLES = new Set(['option', 'menuitem', 'treeitem', 'gridcell', 'row', 'tab', 'radio']);
/** Roles that tell assistive technology the element carries no meaning. */
const NO_ROLE = new Set(['presentation', 'none']);
/** Fields that need a label. */
const FIELDS = new Set(['input', 'select', 'textarea', 'Input', 'Textarea']);
/** Input types that need no label: hidden, or labelled by their value or alt. */
const UNLABELLED_INPUTS = new Set(['hidden', 'submit', 'button', 'reset', 'image']);
/** Wrappers that label the field inside them. */
const LABELLING = /^(?:label|\w*Label|FormControl|FormItem|Field|Field\.Root)$/;
/**
 * Click handlers that are not an action on the element itself: one that only stops the event, a
 * named stopper (`stopRowToggle`), and one that acts only on clicks on the element itself, not on
 * the controls inside it (a backdrop).
 */
const NOT_AN_ACTION = [
  /^\{\s*(?:\(\s*\w+(?:\s*:\s*[\w.<>]+)?\s*\)|\w+)\s*=>\s*\{?\s*\w+\.(?:stopPropagation|preventDefault)\(\)\s*;?\s*\}?\s*\}$/,
  /^\{\s*(?:stop|prevent)[A-Z]\w*\s*\}$/,
  /\.target\s*[!=]==?\s*\w+\.currentTarget|\.currentTarget\s*[!=]==?\s*\w+\.target/,
];
/** A class list that hides the element (Tailwind's `hidden` is `display: none`). */
const HIDDEN_CLASS = /(?:^|[\s'"`])hidden(?:$|[\s'"`])/;

/**
 * @typedef {object} Failure
 * @property {string} code Rule code from RULES.
 * @property {string} file Path as found.
 * @property {number} line One-based line.
 * @property {string} message One line for people.
 */

/**
 * @typedef {object} Attr
 * @property {string | null} text The value's text: the string's content, or the expression with
 *   its braces; null for an attribute with no value.
 * @property {boolean} literal True for a quoted string.
 */

/**
 * @typedef {object} Tag
 * @property {'open' | 'close'} kind Opening or closing tag.
 * @property {string} name Element name; empty for a fragment.
 * @property {number} offset Offset of the `<`.
 * @property {Map<string, Attr>} attrs Attributes by name.
 * @property {boolean} spread Whether it spreads props.
 * @property {boolean} selfClosing Whether it ends with `/>`.
 */

/**
 * Blanks comments, and in `code` also the insides of strings and templates, keeping offsets and
 * newlines. In JSX text an apostrophe after a letter, a quote with no partner on its line, and
 * `//` right after a `:` (a URL) are text, not code.
 * @param {string} source File text.
 * @returns {{ code: string, bare: string }} `code` without comments or strings; `bare` without comments.
 */
export function mask(source) {
  const code = source.split('');
  const bare = source.split('');
  const n = source.length;
  /**
   * Blanks a range, keeping newlines.
   * @param {string[]} out Output characters.
   * @param {number} from First offset.
   * @param {number} to Offset after the last.
   */
  const blank = (out, from, to) => {
    for (let k = from; k < to; k += 1) if (out[k] !== '\n') out[k] = ' ';
  };
  /**
   * Finds the end of a template literal, nested templates included.
   * @param {number} from Offset after the opening backtick.
   * @returns {number} Offset after the closing backtick.
   */
  const templateEnd = (from) => {
    let k = from;
    let depth = 0;
    while (k < n) {
      const c = source[k];
      if (c === '\\') k += 2;
      else if (depth === 0 && c === '`') return k + 1;
      else if (c === '$' && source[k + 1] === '{') {
        depth += 1;
        k += 2;
      } else if (depth > 0 && c === '}') {
        depth -= 1;
        k += 1;
      } else if (depth > 0 && c === '`') k = templateEnd(k + 1);
      else k += 1;
    }
    return n;
  };
  let i = 0;
  while (i < n) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/' && source[i - 1] !== ':') {
      const end = source.indexOf('\n', i);
      const stop = end === -1 ? n : end;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? n : end + 2;
      blank(code, i, stop);
      blank(bare, i, stop);
      i = stop;
    } else if (c === '`') {
      const stop = templateEnd(i + 1);
      blank(code, i + 1, stop - 1);
      i = stop;
    } else if (c === '"' || c === "'") {
      const before = source[i - 1] ?? '';
      let k = i + 1;
      while (k < n && source[k] !== c && source[k] !== '\n') k += source[k] === '\\' ? 2 : 1;
      if (/[\p{L}\p{N}]/u.test(before) || source[k] !== c) i += 1;
      else {
        blank(code, i + 1, k);
        i = k + 1;
      }
    } else i += 1;
  }
  return { code: code.join(''), bare: bare.join('') };
}

/**
 * Finds the offset after the brace that closes the one at `from`, counting only braces in code.
 * @param {string} code Masked code.
 * @param {number} from Offset of `{`.
 * @returns {number} Offset after the matching `}`, or the end of the text.
 */
function braceEnd(code, from) {
  let depth = 0;
  for (let k = from; k < code.length; k += 1) {
    if (code[k] === '{') depth += 1;
    else if (code[k] === '}') {
      depth -= 1;
      if (depth === 0) return k + 1;
    }
  }
  return code.length;
}

/**
 * Reads the JSX tags of a file in order, opening and closing. A `<` counts as a tag when a name
 * follows it at once and it stands where an expression starts, or anywhere inside an element.
 * @param {string} source File text.
 * @returns {Tag[]} Tags in source order.
 */
export function readTags(source) {
  const { code, bare } = mask(source);
  /** @type {Tag[]} */
  const tags = [];
  let depth = 0;
  const start = /<(\/?)([A-Za-z][\w.:-]*)?(?=[\s/>])|<(\/?)>/g;
  for (let m = start.exec(code); m !== null; m = start.exec(code)) {
    const offset = m.index;
    const closing = (m[1] ?? m[3] ?? '') === '/';
    const name = m[2] ?? '';
    const before = code.slice(0, offset).trimEnd();
    const prev = before.at(-1) ?? '';
    if (depth === 0 && /[\w$.)\]]/.test(prev) && !/\breturn$/.test(before)) continue;
    if (closing) {
      const end = code.indexOf('>', offset);
      tags.push({
        kind: 'close',
        name,
        offset,
        attrs: new Map(),
        spread: false,
        selfClosing: false,
      });
      depth = Math.max(0, depth - 1);
      start.lastIndex = end === -1 ? code.length : end + 1;
      continue;
    }
    /** @type {Map<string, Attr>} */
    const attrs = new Map();
    let spread = false;
    let selfClosing = false;
    let k = offset + 1 + name.length;
    while (k < code.length) {
      const c = code[k];
      if (/\s/.test(c)) k += 1;
      else if (c === '/' && code[k + 1] === '>') {
        selfClosing = true;
        k += 2;
        break;
      } else if (c === '>') {
        k += 1;
        break;
      } else if (c === '{') {
        const end = braceEnd(code, k);
        if (
          bare
            .slice(k + 1, end - 1)
            .trim()
            .startsWith('...')
        )
          spread = true;
        k = end;
      } else {
        const attr = /^[\w:.-]+/.exec(code.slice(k, k + 200));
        if (attr === null) {
          k += 1;
          continue;
        }
        const attrName = attr[0];
        k += attrName.length;
        while (/\s/.test(code[k] ?? '')) k += 1;
        if (code[k] !== '=') {
          attrs.set(attrName, { text: null, literal: false });
          continue;
        }
        k += 1;
        while (/\s/.test(code[k] ?? '')) k += 1;
        const q = bare[k];
        if (q === '"' || q === "'") {
          const close = bare.indexOf(q, k + 1);
          const stop = close === -1 ? code.length : close;
          attrs.set(attrName, { text: bare.slice(k + 1, stop), literal: true });
          k = stop + 1;
        } else if (code[k] === '{') {
          const end = braceEnd(code, k);
          attrs.set(attrName, { text: bare.slice(k, end), literal: false });
          k = end;
        } else k += 1;
      }
    }
    tags.push({ kind: 'open', name, offset, attrs, spread, selfClosing });
    if (!selfClosing) depth += 1;
    start.lastIndex = k;
  }
  return tags;
}

/**
 * Reads an attribute's static value: the string, or the text of a literal inside braces.
 * @param {Attr | undefined} attr The attribute.
 * @returns {string | null | undefined} The value; null for no value; undefined when not static.
 */
function staticValue(attr) {
  if (attr === undefined) return undefined;
  if (attr.text === null) return null;
  if (attr.literal) return attr.text;
  const inner = /^\{\s*(?:(['"])(.*)\1|(-?\d+|true|false))\s*\}$/.exec(attr.text);
  if (inner === null) return undefined;
  return inner[2] ?? inner[3];
}

/**
 * Tells whether an attribute is set to true: written bare, as "true" or as {true}.
 * @param {Attr | undefined} attr The attribute.
 * @returns {boolean} True when it is statically true.
 */
function isTrue(attr) {
  const value = staticValue(attr);
  return value === null || value === 'true';
}

/**
 * Reads a static tabIndex.
 * @param {Tag} tag The tag.
 * @returns {number | null | undefined} The number, null when absent, undefined when not static.
 */
function tabIndexOf(tag) {
  const attr = tag.attrs.get('tabIndex') ?? tag.attrs.get('tabindex');
  if (attr === undefined) return null;
  const value = staticValue(attr);
  if (value === undefined || value === null) return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

/**
 * Tells whether a native element takes focus with Tab.
 * @param {Tag} tag The tag.
 * @returns {boolean} True when it is focusable in the tab order.
 */
function isFocusable(tag) {
  const tabIndex = tabIndexOf(tag);
  if (typeof tabIndex === 'number') return tabIndex >= 0;
  if (tabIndex === undefined || !/^[a-z]/.test(tag.name)) return false;
  if (tag.attrs.has('disabled') && staticValue(tag.attrs.get('disabled')) !== 'false') return false;
  switch (tag.name) {
    case 'button':
    case 'select':
    case 'textarea':
    case 'summary':
    case 'iframe':
      return true;
    case 'a':
    case 'area':
      return tag.attrs.has('href');
    case 'input':
      return staticValue(tag.attrs.get('type')) !== 'hidden';
    default:
      return isTrue(tag.attrs.get('contentEditable')) && tag.attrs.has('contentEditable');
  }
}

/**
 * Finds the waivers in a file: one-based line to the rules waived on it and the next line.
 * @param {string} source File text.
 * @returns {Map<number, Set<string>>} Rules waived per line.
 */
function waivers(source) {
  /** @type {Map<number, Set<string>>} */
  const out = new Map();
  source.split('\n').forEach((text, index) => {
    for (const m of text.matchAll(WAIVER)) {
      for (const line of [index + 1, index + 2]) {
        const set = out.get(line) ?? new Set();
        set.add(m[1] ?? '');
        out.set(line, set);
      }
    }
  });
  return out;
}

/**
 * Checks one file's text.
 * @param {string} file Path, for the report.
 * @param {string} source File text.
 * @returns {Failure[]} Failures, in source order.
 */
export function checkSource(file, source) {
  const tags = readTags(source);
  const waived = waivers(source);
  const lineOf = (/** @type {number} */ offset) => source.slice(0, offset).split('\n').length;
  /** @type {Failure[]} */
  const failures = [];
  /**
   * Records a failure unless a waiver covers it.
   * @param {string} code Rule code.
   * @param {Tag} tag The tag.
   * @param {string} message One line for people.
   */
  const fail = (code, tag, message) => {
    const line = lineOf(tag.offset);
    if (waived.get(line)?.has(code) === true) return;
    failures.push({ code, file, line, message });
  };
  const htmlFor = new Set(
    tags.flatMap((tag) => {
      const value = staticValue(tag.attrs.get('htmlFor'));
      return typeof value === 'string' ? [value] : [];
    }),
  );
  /** @type {{ name: string, hidden: boolean }[]} */
  const stack = [];
  for (const tag of tags) {
    if (tag.kind === 'close') {
      const at = stack.findLastIndex((open) => open.name === tag.name);
      if (at !== -1) stack.length = at;
      continue;
    }
    const { name, attrs, spread } = tag;
    const intrinsic = /^[a-z][a-z0-9]*$/.test(name);
    const role = staticValue(attrs.get('role'));
    const label = `<${name}>`;

    if (intrinsic && attrs.has('onClick') && !NATIVE_CONTROLS.has(name)) {
      const handler = attrs.get('onClick')?.text ?? '';
      const hidden = isTrue(attrs.get('aria-hidden'));
      const keys = ['onKeyDown', 'onKeyUp', 'onKeyPress'].some((key) => attrs.has(key));
      const tabIndex = tabIndexOf(tag);
      const notAction = NOT_AN_ACTION.some((pattern) => pattern.test(handler));
      if (hidden || notAction || (typeof role === 'string' && NO_ROLE.has(role))) {
        // A backdrop, an event stopper, or an element marked as carrying no meaning.
      } else if (keys && (!attrs.has('role') || tabIndex !== null)) {
        // Keys handled: with no role, they bubble from controls inside (delegation); with a role
        // and a tabIndex, the element is its own keyboard target.
      } else if (typeof role === 'string' && CHILD_ROLES.has(role)) {
        // Its composite parent handles the keys and focus.
      } else if (role === undefined && attrs.has('role')) {
        // A role from an expression: cannot tell.
      } else if (typeof role !== 'string' || !WIDGET_ROLES.has(role)) {
        // With no role, a spread may bring one.
        if (attrs.has('role') || !spread)
          fail(
            'click-without-key',
            tag,
            `${label} has onClick but is not a control: use <button> (or <a href> to navigate)`,
          );
      } else {
        const missing = [];
        if (!keys) missing.push('a key handler');
        if (tabIndex === null) missing.push('tabIndex');
        if (missing.length > 0 && !spread)
          fail(
            'click-without-key',
            tag,
            `${label} role="${role}" has onClick but no ${missing.join(' or ')}: use <button>, or add them`,
          );
      }
    }

    if (name === 'img' && !attrs.has('alt') && !spread)
      fail('img-alt', tag, '<img> has no alt: describe it, or alt="" when it is decorative');

    const type = staticValue(attrs.get('type'));
    if (
      FIELDS.has(name) &&
      !(name.toLowerCase() === 'input' && typeof type === 'string' && UNLABELLED_INPUTS.has(type))
    ) {
      const id = attrs.get('id');
      const idValue = staticValue(id);
      const named = ['aria-label', 'aria-labelledby', 'title'].some((key) => attrs.has(key));
      const className = attrs.get('className')?.text ?? '';
      const hidden =
        attrs.has('hidden') || isTrue(attrs.get('aria-hidden')) || HIDDEN_CLASS.test(className);
      const wrapped = stack.some((open) => LABELLING.test(open.name));
      const linked = typeof idValue === 'string' && htmlFor.has(idValue);
      const unknownId = id !== undefined && typeof idValue !== 'string';
      if (!named && !wrapped && !linked && !unknownId && !hidden && !spread)
        fail(
          'field-label',
          tag,
          `${label} has no label: tie a <label htmlFor> to its id, wrap it in <label>, or add aria-label`,
        );
    }

    const tabIndex = tabIndexOf(tag);
    if (typeof tabIndex === 'number' && tabIndex > 0)
      fail('positive-tabindex', tag, `${label} has tabIndex ${tabIndex}: use 0 or -1`);

    const hiddenHere = isTrue(attrs.get('aria-hidden')) && attrs.has('aria-hidden');
    const inert = attrs.has('inert') && staticValue(attrs.get('inert')) !== 'false';
    if (isFocusable(tag) && (hiddenHere || stack.some((open) => open.hidden)))
      fail(
        'aria-hidden-focusable',
        tag,
        `${label} can take focus but is ${hiddenHere ? 'marked' : 'inside'} aria-hidden: use inert to hide a region`,
      );

    if (!tag.selfClosing) stack.push({ name, hidden: hiddenHere && !inert });
  }
  return failures;
}

/**
 * Lists the files to read under a path.
 * @param {string} path File or folder.
 * @param {boolean} includeUi Whether to read shadcn's `components/ui/`.
 * @returns {string[]} Files, sorted.
 */
function sourceFiles(path, includeUi) {
  /** @type {string[]} */
  const out = [];
  /** @param {string} p Path. */
  const visit = (p) => {
    const stat = statSync(p);
    if (stat.isDirectory()) {
      for (const entry of readdirSync(p).sort()) {
        if (SKIP_DIRS.has(entry)) continue;
        const child = join(p, entry);
        if (!includeUi && `${sep}${child}${sep}`.includes(`${sep}components${sep}ui${sep}`))
          continue;
        visit(child);
      }
    } else if (SOURCE.test(p) && !NOT_SOURCE.test(p)) out.push(p);
  };
  visit(path);
  return out;
}

/**
 * Checks every React file under the paths.
 * @param {string[]} paths Files or folders.
 * @param {boolean} includeUi Whether to read shadcn's `components/ui/`.
 * @returns {{ files: string[], failures: Failure[] }} Files read and failures.
 */
export function checkPaths(paths, includeUi) {
  const files = [...new Set(paths.flatMap((path) => sourceFiles(path, includeUi)))];
  const failures = files.flatMap((file) => checkSource(file, readFileSync(file, 'utf8')));
  if (files.length === 0)
    failures.push({
      code: 'no-files',
      file: paths.join(', '),
      line: 0,
      message: 'no .tsx or .jsx files to check',
    });
  return { files, failures };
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
  const paths = positionals.length > 0 ? positionals : ['src'];
  for (const path of paths) {
    if (!existsSync(path)) {
      process.stderr.write(`no such file or folder: ${path}\n`);
      return 2;
    }
  }
  const { files, failures } = checkPaths(paths, values['include-ui'] === true);
  const ok = failures.length === 0;
  if (values.json === true) {
    process.stdout.write(`${JSON.stringify({ ok, files: files.length, failures }, null, 2)}\n`);
  } else {
    for (const f of failures)
      process.stdout.write(
        `${relative('.', f.file) || f.file}:${f.line} ${f.code}: ${f.message}\n`,
      );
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
