#!/usr/bin/env node
// Scans TypeScript files for the coding-guideline rules a line scan can catch: enum, #private,
// namespaces, default exports, export lists, any, type assertions, suppression comments without a
// reason, and declarations without a JSDoc block. A stopgap for repos without the shared lint
// config; when both run, the lint result wins.
// Usage: node scan-ts.mjs [<file-or-folder> ...] [--json]   (default: src)
// Exit codes: 0 nothing found, 1 at least one finding, 2 usage error or no TypeScript files.

import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

/** Folders never searched. */
const SKIP_DIRS = new Set(['.git', 'node_modules', 'dist', 'coverage']);

/** Rules checked on code with strings and comments blanked out. Each has a stable code. */
export const CODE_RULES = [
  { code: 'no-enum', pattern: /^\s*(?:export\s+)?(?:declare\s+)?(?:const\s+)?enum\s+[\w$]/ },
  { code: 'no-private-field', pattern: /(?:^|[\s;{(.])#[A-Za-z_$][\w$]*/ },
  { code: 'no-namespace', pattern: /^\s*(?:export\s+)?(?:declare\s+)?namespace\s+[\w$]/ },
  { code: 'no-default-export', pattern: /\bexport\s+default\b/ },
  { code: 'no-export-list', pattern: /\bexport\s+(?:type\s+)?\{/ },
  // After `:`, `as`, `<`, `|` or `&`, `any` is a type even when an initializer follows; after a
  // comma it is a type only where a type list goes on (`>`, `]`, `|`, `&`, `[]`), not a name.
  {
    code: 'no-any',
    pattern: /(?::|\bas|<|\||&)\s*any\b(?!\s*\()|,\s*any\b(?=\s*(?:[>\]|&]|\[\]))/,
  },
  { code: 'no-type-assertion', pattern: /\bas\s+(?!const\b)[A-Za-z_$({[]/ },
];

/** ESLint rule names, mapped to the scanner codes a disable comment for that rule covers. */
export const ESLINT_RULE_CODES = {
  'no-restricted-syntax': ['no-enum', 'no-private-field', 'no-export-list'],
  '@typescript-eslint/no-namespace': ['no-namespace'],
  'import-x/no-default-export': ['no-default-export'],
  'import/no-default-export': ['no-default-export'],
  'no-restricted-exports': ['no-default-export'],
  '@typescript-eslint/no-explicit-any': ['no-any'],
  '@typescript-eslint/no-unsafe-argument': ['no-any'],
  '@typescript-eslint/no-unsafe-assignment': ['no-any'],
  '@typescript-eslint/no-unsafe-call': ['no-any'],
  '@typescript-eslint/no-unsafe-member-access': ['no-any'],
  '@typescript-eslint/no-unsafe-return': ['no-any'],
  '@typescript-eslint/consistent-type-assertions': ['no-type-assertion'],
  '@typescript-eslint/no-unsafe-type-assertion': ['no-type-assertion'],
  'jsdoc/require-jsdoc': ['jsdoc-missing'],
  'jsdoc/require-description': ['jsdoc-missing'],
};

/**
 * Reads the scanner codes a disable comment with a reason covers on its target line. A comment
 * that names no rule covers every code, as ESLint does; one without a reason covers none.
 * @param {string} line Raw line that may hold the comment.
 * @param {'next-line' | 'line'} kind Which directive to read.
 * @returns {Set<string> | 'all'} Codes covered, or "all".
 */
export function disabledCodes(line, kind) {
  const match = new RegExp(`eslint-disable-${kind}\\b([^\\n]*?)\\s--\\s*\\S`).exec(line);
  if (match === null) return new Set();
  const names = match[1]
    .replace(/\*\/.*$/, '')
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  if (names.length === 0) return 'all';
  return new Set(names.flatMap((name) => ESLINT_RULE_CODES[name] ?? []));
}

/** Declarations that need a JSDoc block right above them. */
const DECLARATION =
  /^\s*(?:export\s+)?(?:declare\s+)?(?:abstract\s+)?(?:async\s+)?(?:function\*?|class|interface|type)\s+[\w$]|^\s*(?:export\s+)?const\s+[\w$]+\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[\w$]+)\s*(?::[^=]+)?=>/;

/** Class members that need a JSDoc block: constructors, methods, accessors and fields. */
const MEMBER =
  /^\s*(?:(?:public|private|protected|static|readonly|abstract|override|declare|async)\s+)*(?:get\s+|set\s+|\*\s*)?(?:constructor|[A-Za-z_$][\w$]*)\s*[?!]?\s*(?:[(<:=;]|$)/;

/**
 * @typedef {object} Finding
 * @property {string} file Path relative to the working folder.
 * @property {number} line 1-based line number.
 * @property {string} code Stable rule code.
 * @property {string} text The line, trimmed.
 */

/**
 * Blanks out strings, template text and comments, keeping line breaks, so rules see only code.
 * @param {string} source TypeScript source.
 * @returns {string} Source of the same length with non-code replaced by spaces.
 */
export function blankNonCode(source) {
  let out = '';
  let i = 0;
  while (i < source.length) {
    const c = source[i];
    const next = source[i + 1];
    if (c === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') {
        out += ' ';
        i += 1;
      }
    } else if (c === '/' && next === '*') {
      const end = source.indexOf('*/', i + 2);
      const stop = end === -1 ? source.length : end + 2;
      out += source.slice(i, stop).replace(/[^\n]/g, ' ');
      i = stop;
    } else if (c === "'" || c === '"' || c === '`') {
      let j = i + 1;
      while (j < source.length && source[j] !== c) {
        if (source[j] === '\\') j += 1;
        else if (c !== '`' && source[j] === '\n') break;
        j += 1;
      }
      const closed = j < source.length && source[j] === c;
      out += c + source.slice(i + 1, j).replace(/[^\n]/g, ' ') + (closed ? c : '');
      // An unclosed quote (a regex such as /'/, or JSX text) stops at the line end; keep the newline.
      i = closed ? j + 1 : j;
    } else {
      out += c;
      i += 1;
    }
  }
  return out;
}

/**
 * Reports whether the lines above a declaration end a JSDoc block, skipping decorators.
 * @param {string[]} raw Original lines.
 * @param {number} index Line index of the declaration.
 * @returns {boolean} True when a JSDoc block sits right above it.
 */
function hasJsdoc(raw, index) {
  let i = index - 1;
  while (i >= 0 && (raw[i].trim() === '' || raw[i].trim().startsWith('@'))) i -= 1;
  if (i < 0 || !raw[i].trim().endsWith('*/')) return false;
  while (i >= 0 && !raw[i].includes('/*')) i -= 1;
  return i >= 0 && raw[i].includes('/**');
}

/**
 * Scans one file.
 * @param {string} source TypeScript source.
 * @returns {Array<{ line: number, code: string, text: string }>} Findings, in line order.
 */
export function scanSource(source) {
  const raw = source.split('\n');
  const code = blankNonCode(source).split('\n');
  /** @type {Array<{ line: number, code: string, text: string }>} */
  const findings = [];
  /** Open blocks; "class" marks a class body. */
  /** @type {string[]} */
  const blocks = [];
  let pendingClass = false;
  /** Open parentheses, so parameters of a multi-line signature are not read as members. */
  let parens = 0;
  code.forEach((line, index) => {
    const text = raw[index].trim();
    /**
     * Records a finding on this line.
     * @param {string} rule Rule code.
     * @returns {void}
     */
    const add = (rule) => {
      findings.push({ line: index + 1, code: rule, text });
    };
    const isImportExportLine =
      /^\s*(?:import|export\s+(?:type\s+)?(?:\{|\*))/.test(line) ||
      /^\s*(?:type\s+)?[\w$]+\s+as\s+[\w$]+,?\s*$/.test(line);
    const previous = index > 0 ? raw[index - 1] : '';
    const fromPrevious = disabledCodes(previous, 'next-line');
    const fromLine = disabledCodes(raw[index], 'line');
    /**
     * Reports whether a disable comment with a reason covers a code on this line.
     * @param {string} rule Scanner code.
     * @returns {boolean} True when the code is disabled here.
     */
    const isDisabled = (rule) =>
      fromPrevious === 'all' || fromLine === 'all' || fromPrevious.has(rule) || fromLine.has(rule);
    // A mapped type's key remapping (`[K in keyof T as Other<K>]`) is not a cast.
    const withoutRemaps = line.replace(/(\[\s*[\w$]+\s+in\s+[^\]]*?)\bas\b/g, '$1  ');
    for (const rule of CODE_RULES) {
      if (rule.code === 'no-type-assertion' && isImportExportLine) continue;
      const target = rule.code === 'no-type-assertion' ? withoutRemaps : line;
      if (!isDisabled(rule.code) && rule.pattern.test(target)) add(rule.code);
    }
    const disable = /eslint-disable(?:-next-line|-line)?\b(.*)$/.exec(raw[index]);
    if (disable !== null && !/\s--\s*\S/.test(disable[1])) add('disable-without-reason');
    if (/@ts-ignore\b/.test(raw[index])) add('ts-ignore');
    const expect = /@ts-expect-error\b:?\s*(.*)$/.exec(raw[index]);
    if (expect !== null && expect[1].replace(/\*\/\s*$/, '').trim().length < 10) {
      add('ts-suppression-without-reason');
    }
    const inClassBody = blocks[blocks.length - 1] === 'class';
    const declares =
      parens === 0 &&
      (inClassBody ? MEMBER.test(line) && !/^\s*[}\]),]/.test(line) : DECLARATION.test(line));
    if (declares && line.trim() !== '' && !hasJsdoc(raw, index) && !isDisabled('jsdoc-missing')) {
      add('jsdoc-missing');
    }
    if (/\bclass\s+[\w$]/.test(line)) pendingClass = true;
    for (const ch of line) {
      if (ch === '{') {
        blocks.push(pendingClass ? 'class' : 'block');
        pendingClass = false;
      } else if (ch === '}') blocks.pop();
      else if (ch === '(') parens += 1;
      else if (ch === ')') parens = Math.max(parens - 1, 0);
    }
  });
  return findings;
}

/**
 * Lists the TypeScript files under the given paths.
 * @param {string[]} paths Files or folders.
 * @returns {string[]} File paths, sorted.
 */
function listFiles(paths) {
  /** @type {string[]} */
  const files = [];
  /**
   * Adds one path, recursing into folders.
   * @param {string} path File or folder.
   * @returns {void}
   */
  const visit = (path) => {
    if (statSync(path).isDirectory()) {
      for (const entry of readdirSync(path)) {
        if (!SKIP_DIRS.has(entry)) visit(join(path, entry));
      }
    } else if (/\.(?:m|c)?tsx?$/.test(path) && !path.endsWith('.d.ts')) files.push(path);
  };
  for (const path of paths) if (existsSync(path)) visit(path);
  return files.sort();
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
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.stderr.write('usage: scan-ts.mjs [<file-or-folder> ...] [--json]\n');
    return 2;
  }
  const paths = parsed.positionals.length > 0 ? parsed.positionals : ['src'];
  const files = listFiles(paths);
  if (files.length === 0) {
    process.stderr.write(`no TypeScript files under ${paths.join(', ')}\n`);
    return 2;
  }
  /** @type {Finding[]} */
  const findings = [];
  for (const file of files) {
    for (const finding of scanSource(readFileSync(file, 'utf8'))) {
      findings.push({ file: relative(process.cwd(), file), ...finding });
    }
  }
  const ok = findings.length === 0;
  if (parsed.values.json) {
    process.stdout.write(`${JSON.stringify({ ok, files: files.length, findings }, null, 2)}\n`);
  } else if (ok) process.stdout.write(`coding guidelines: ${files.length} files, nothing found\n`);
  else {
    for (const f of findings) process.stderr.write(`${f.file}:${f.line}: ${f.code}: ${f.text}\n`);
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
